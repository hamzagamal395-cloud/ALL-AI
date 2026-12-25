import crypto from 'node:crypto';
import type { VideoAspectRatio, VideoJobStatus, VideoResolution } from '../../types/video.ts';
import type { VideoPollOutput, VideoProviderAdapter, VideoSubmitInput, VideoSubmitOutput } from './types.ts';
import { readResponseBufferLimited } from './storage.ts';

function aspectToSiliconFlowSize(aspect: VideoAspectRatio, resolution: VideoResolution): string {
  if (resolution === '480p') {
    if (aspect === '9:16') return '480x832';
    if (aspect === '1:1') return '640x640';
    return '832x480';
  }
  if (aspect === '9:16') return '720x1280';
  if (aspect === '1:1') return '960x960';
  return '1280x720';
}

const REPLICATE_LTX_FRAME_STEPS: Array<{ sec: number; frames: number }> = [
  { sec: 4, frames: 97 },
  { sec: 5, frames: 129 },
  { sec: 7, frames: 161 },
  { sec: 8, frames: 193 },
  { sec: 9, frames: 225 },
  { sec: 11, frames: 257 },
];

function snapReplicateLtxFrames(durationSec: number): number {
  let best = REPLICATE_LTX_FRAME_STEPS[0];
  let bestDiff = Math.abs(durationSec - best.sec);
  for (const step of REPLICATE_LTX_FRAME_STEPS) {
    const diff = Math.abs(durationSec - step.sec);
    if (diff < bestDiff) {
      best = step;
      bestDiff = diff;
    }
  }
  return best.frames;
}

function alignFrames(durationSec: number, fps: number, step: number, min: number, max: number): number {
  const raw = Math.round(durationSec * fps);
  const aligned = Math.round((raw - 1) / step) * step + 1;
  return Math.max(min, Math.min(max, aligned));
}

function assertAllowedHost(
  urlStr: string,
  allowedHosts: string[],
  allowSubdomains = false,
): URL {
  const parsed = new URL(urlStr);
  if (parsed.protocol !== 'https:' || parsed.username || parsed.password || parsed.port) {
    throw new Error('Upstream provider URL must use HTTPS on the default port without embedded credentials.');
  }

  const hostname = parsed.hostname.toLowerCase().replace(/\.$/, '');
  const allowed = allowedHosts.some((rawHost) => {
    const host = rawHost.toLowerCase();
    return hostname === host || (allowSubdomains && hostname.endsWith(`.${host}`));
  });

  if (!allowed) {
    throw new Error(`Blocked unexpected upstream host: ${hostname}`);
  }
  return parsed;
}

async function readErrorBody(res: Response): Promise<string> {
  try {
    const json = (await res.json()) as {
      error?: string | { message?: string };
      detail?: string;
      message?: string;
    };
    if (typeof json.error === 'string') return json.error;
    if (json.error?.message) return json.error.message;
    if (json.detail) return json.detail;
    if (json.message) return json.message;
    return `HTTP ${res.status}`;
  } catch {
    return `HTTP ${res.status}`;
  }
}

// 1. SiliconFlow Adapter (async submit + poll for MiniMax-H3)
export const siliconFlowVideoAdapter: VideoProviderAdapter = {
  id: 'siliconflow',

  async submit(input: VideoSubmitInput): Promise<VideoSubmitOutput> {
    const body: Record<string, unknown> = {
      model: input.apiModelId,
      prompt: input.prompt,
      duration: input.durationSec,
      resolution: input.resolution,
      ratio: input.aspectRatio,
    };
    if (input.mode === 'image_to_video' && input.referenceImageDataUrl) {
      body['images'] = [{ url: input.referenceImageDataUrl, role: 'first_frame' }];
    }

    const res = await fetch('https://api.siliconflow.com/v1/video/submit', {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${input.apiKey}`,
      },
      body: JSON.stringify(body),
      redirect: 'error',
      signal: AbortSignal.timeout(30_000),
    });

    if (!res.ok) {
      const detail = await readErrorBody(res);
      if (res.status === 402) {
        throw new Error(`SiliconFlow credits exhausted: ${detail}`);
      }
      if (res.status === 401 || res.status === 403) {
        throw new Error('SiliconFlow rejected your API key. Update it in Settings > Connected Providers.');
      }
      throw new Error(`SiliconFlow video submit failed: ${detail.slice(0, 220)}`);
    }

    const data = (await res.json()) as { requestId?: string; request_id?: string };
    const reqId = data.requestId || data.request_id;
    if (!reqId) {
      throw new Error('SiliconFlow did not return a valid job requestId.');
    }

    return {
      status: 'queued',
      externalJobId: reqId,
      pollUrl: 'https://api.siliconflow.com/v1/video/status',
    };
  },

  async poll(apiKey: string, externalJobId: string): Promise<VideoPollOutput> {
    const res = await fetch('https://api.siliconflow.com/v1/video/status', {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${apiKey}`,
      },
      body: JSON.stringify({ requestId: externalJobId }),
      redirect: 'error',
      signal: AbortSignal.timeout(15_000),
    });

    if (!res.ok) {
      const detail = await readErrorBody(res);
      return { status: 'failed', errorMessage: `SiliconFlow poll error: ${detail}` };
    }

    const data = (await res.json()) as {
      status?: string;
      reason?: string;
      results?: { videos?: { url?: string }[] };
    };

    const st = (data.status || '').toLowerCase();
    if (st === 'succeed' || st === 'succeeded' || st === 'completed') {
      const url = data.results?.videos?.[0]?.url ?? null;
      if (!url) {
        return { status: 'failed', errorMessage: 'Provider completed job without a video URL.' };
      }
      return { status: 'succeeded', outputVideoUrl: url };
    }
    if (st === 'failed' || st === 'error') {
      return { status: 'failed', errorMessage: data.reason || 'SiliconFlow video generation failed.' };
    }
    if (st === 'inqueue' || st === 'queued') {
      return { status: 'queued' };
    }
    return { status: 'processing' };
  },
};

// 2. Replicate Adapter (async prediction submit + poll)
export const replicateVideoAdapter: VideoProviderAdapter = {
  id: 'replicate',

  async submit(input: VideoSubmitInput): Promise<VideoSubmitOutput> {
    const isLtx = input.apiModelId.includes('ltx-video');
    const modelInput: Record<string, unknown> = {
      prompt: input.prompt,
      aspect_ratio: input.aspectRatio,
    };

    if (isLtx) {
      modelInput['length'] = snapReplicateLtxFrames(input.durationSec);
      if (input.mode === 'image_to_video' && input.referenceImageDataUrl) {
        modelInput['image'] = input.referenceImageDataUrl;
      }
    } else {
      modelInput['resolution'] = input.resolution;
      modelInput['frames_per_second'] = 16;
      modelInput['num_frames'] = alignFrames(input.durationSec, 16, 4, 81, 121);
      if (input.mode === 'image_to_video' && input.referenceImageDataUrl) {
        modelInput['image'] = input.referenceImageDataUrl;
      }
    }

    const endpoint = `https://api.replicate.com/v1/models/${input.apiModelId}/predictions`;
    assertAllowedHost(endpoint, ['api.replicate.com']);

    const res = await fetch(endpoint, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${input.apiKey}`,
      },
      body: JSON.stringify({ input: modelInput }),
      redirect: 'error',
      signal: AbortSignal.timeout(30_000),
    });

    if (!res.ok) {
      const detail = await readErrorBody(res);
      if (res.status === 402) {
        throw new Error(`Replicate requires active prepaid credits for this model: ${detail}`);
      }
      if (res.status === 401 || res.status === 403) {
        throw new Error('Replicate rejected your API token. Update it in Settings > Connected Providers.');
      }
      throw new Error(`Replicate video submit failed: ${detail.slice(0, 220)}`);
    }

    const pred = (await res.json()) as {
      id?: string;
      status?: string;
      urls?: { get?: string };
      output?: string | string[];
      error?: string;
    };

    if (!pred.id) {
      throw new Error('Replicate did not return a prediction ID.');
    }

    const directOutput = Array.isArray(pred.output) ? pred.output[0] : pred.output;
    return {
      status: mapReplicateStatus(pred.status),
      externalJobId: pred.id,
      pollUrl: pred.urls?.get ?? `https://api.replicate.com/v1/predictions/${pred.id}`,
      outputVideoUrl: typeof directOutput === 'string' ? directOutput : null,
      errorMessage: pred.error ?? null,
    };
  },

  async poll(apiKey: string, externalJobId: string, pollUrl?: string | null): Promise<VideoPollOutput> {
    const rawUrl = pollUrl || `https://api.replicate.com/v1/predictions/${encodeURIComponent(externalJobId)}`;
    const safeUrl = assertAllowedHost(rawUrl, ['api.replicate.com']);

    const res = await fetch(safeUrl, {
      method: 'GET',
      headers: {
        Authorization: `Bearer ${apiKey}`,
        Accept: 'application/json',
      },
      redirect: 'error',
      signal: AbortSignal.timeout(15_000),
    });

    if (!res.ok) {
      const detail = await readErrorBody(res);
      return { status: 'failed', errorMessage: `Replicate poll error: ${detail}` };
    }

    const pred = (await res.json()) as {
      status?: string;
      output?: string | string[] | null;
      error?: string | null;
    };
    const status = mapReplicateStatus(pred.status);
    if (status === 'succeeded') {
      const outUrl = Array.isArray(pred.output) ? pred.output[0] : pred.output;
      if (typeof outUrl !== 'string' || !outUrl) {
        return { status: 'failed', errorMessage: 'Replicate succeeded without returning a video URL.' };
      }
      return { status: 'succeeded', outputVideoUrl: outUrl };
    }
    if (status === 'failed' || status === 'canceled') {
      return { status, errorMessage: pred.error || 'Replicate prediction failed.' };
    }
    return { status };
  },
};

function mapReplicateStatus(s?: string): VideoJobStatus {
  const st = (s || '').toLowerCase();
  if (st === 'succeeded') return 'succeeded';
  if (st === 'failed') return 'failed';
  if (st === 'canceled') return 'canceled';
  if (st === 'processing') return 'processing';
  return 'queued';
}

// Upload a reference image to fal CDN before invoking LTX-2.3 or LTX-2.5 I2V.
// fal documents CDN URLs as the universal file-input format. The input file receives
// a one-hour lifecycle so the public CDN URL does not persist indefinitely.
async function uploadFalReferenceImage(dataUrl: string, apiKey: string): Promise<string> {
  const separatorIndex = dataUrl.indexOf(',');
  const header = separatorIndex >= 0 ? dataUrl.slice(0, separatorIndex) : '';
  const mimeType = header.startsWith('data:') ? header.slice(5, header.indexOf(';')) : '';
  const encoding = header.includes(';') ? header.slice(header.indexOf(';') + 1) : '';
  const base64 = separatorIndex >= 0 ? dataUrl.slice(separatorIndex + 1) : '';

  if (
    !['image/png', 'image/jpeg', 'image/webp'].includes(mimeType) ||
    encoding !== 'base64' ||
    !base64 ||
    !/^[A-Za-z0-9+/=]+$/.test(base64)
  ) {
    throw new Error('Fal LTX-2.3 requires a valid PNG, JPEG, or WEBP base64 reference image.');
  }

  const imageBuffer = Buffer.from(base64, 'base64');
  if (imageBuffer.length === 0 || imageBuffer.length > 5 * 1024 * 1024) {
    throw new Error('Fal reference images must be non-empty and no larger than 5 MB.');
  }

  // Validate the actual file signature before sending user content to Fal's public CDN.
  const hasValidSignature =
    mimeType === 'image/png'
      ? imageBuffer.length >= 8 &&
        imageBuffer.subarray(0, 8).equals(Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]))
      : mimeType === 'image/jpeg'
        ? imageBuffer.length >= 3 &&
          imageBuffer[0] === 0xff &&
          imageBuffer[1] === 0xd8 &&
          imageBuffer[2] === 0xff
        : imageBuffer.length >= 12 &&
          imageBuffer.subarray(0, 4).toString('ascii') === 'RIFF' &&
          imageBuffer.subarray(8, 12).toString('ascii') === 'WEBP';

  if (!hasValidSignature) {
    throw new Error(`Fal reference image bytes do not match the declared ${mimeType} format.`);
  }

  // Initiate through fal's REST endpoint (same flow used by the official JS SDK).
  const initResponse = await fetch(
    'https://rest.fal.ai/storage/upload/initiate?storage_type=fal-cdn-v3',
    {
      method: 'POST',
      headers: {
        Authorization: `Key ${apiKey}`,
        'Content-Type': 'application/json',
        // Uploaded reference images are public to the model runner but expire after one hour.
        'X-Fal-Object-Lifecycle-Preference': JSON.stringify({
          expiration_duration_seconds: 3600,
        }),
      },
      body: JSON.stringify({
        content_type: mimeType,
        file_name: `all-ai-reference-${crypto.randomUUID()}.${mimeType === 'image/jpeg' ? 'jpg' : mimeType.slice('image/'.length)}`,
      }),
      redirect: 'error',
      signal: AbortSignal.timeout(30_000),
    },
  );

  if (!initResponse.ok) {
    const detail = await readErrorBody(initResponse);
    throw new Error(`Fal CDN upload could not be initialized: ${detail.slice(0, 220)}`);
  }

  const initData = (await initResponse.json()) as {
    upload_url?: string;
    file_url?: string;
  };
  if (!initData.upload_url || !initData.file_url) {
    throw new Error('Fal CDN did not return both upload_url and file_url.');
  }

  // Only send the image bytes to fal's CDN upload host, never to an arbitrary URL.
  const uploadUrl = assertAllowedHost(initData.upload_url, ['fal.media'], true);
  const fileUrl = assertAllowedHost(initData.file_url, ['fal.media'], true);
  const uploadResponse = await fetch(uploadUrl, {
    method: 'PUT',
    headers: { 'Content-Type': mimeType },
    body: imageBuffer,
    redirect: 'error',
    signal: AbortSignal.timeout(60_000),
  });

  if (!uploadResponse.ok) {
    const detail = await readErrorBody(uploadResponse);
    throw new Error(`Fal CDN image upload failed: ${detail.slice(0, 220)}`);
  }

  return fileUrl.toString();
}

// 3. fal.ai Queue Adapter (async submit + poll + result fetch)
function falLtxVideoSize(aspectRatio: VideoAspectRatio): string {
  if (aspectRatio === '9:16') return 'portrait_16_9';
  if (aspectRatio === '1:1') return 'square';
  return 'landscape_16_9';
}

export const falVideoAdapter: VideoProviderAdapter = {
  id: 'fal',

  async submit(input: VideoSubmitInput): Promise<VideoSubmitOutput> {
    const isLtx25Fast = input.apiModelId.startsWith('lightricks/ltx-2.5/');
    const isLtx23 = input.apiModelId.startsWith('fal-ai/ltx-2.3-22b/');
    const body: Record<string, unknown> = { prompt: input.prompt };

    if (isLtx25Fast) {
      // LTX-2.5 Fast uses duration/resolution/aspect_ratio enums, not the
      // num_frames/video_size schema used by LTX-2.3.
      const isImageEndpoint = input.apiModelId.includes('/image-to-video/');
      if (isImageEndpoint !== (input.mode === 'image_to_video')) {
        throw new Error('The selected LTX-2.5 endpoint does not match the requested video mode.');
      }
      if (input.mode === 'image_to_video') {
        if (!input.referenceImageDataUrl) {
          throw new Error('LTX-2.5 Image-to-Video requires a reference image.');
        }
        body['image_url'] = await uploadFalReferenceImage(
          input.referenceImageDataUrl,
          input.apiKey,
        );
      } else if (input.mode !== 'text_to_video') {
        throw new Error('LTX-2.5 Fast currently supports text-to-video and image-to-video only in ALL AI.');
      }

      body['duration'] = input.durationSec;
      body['resolution'] = input.resolution;
      body['aspect_ratio'] = input.aspectRatio;
      body['fps'] = 25;
      if (input.cameraMotion) body['camera_motion'] = input.cameraMotion;
      body['generate_audio'] = input.generateAudio ?? true;
    } else if (isLtx23) {
      // Retain the legacy LTX-2.3 V2V path for existing model selections/jobs.
      body['num_frames'] = alignFrames(input.durationSec, 24, 1, 9, 481);
      body['video_size'] = falLtxVideoSize(input.aspectRatio);
      body['fps'] = 24;
      body['generate_audio'] = true;
      body['use_multiscale'] = true;

      if (input.mode === 'image_to_video' && input.referenceImageDataUrl) {
        body['image_url'] = await uploadFalReferenceImage(
          input.referenceImageDataUrl,
          input.apiKey,
        );
      }
      if (input.mode === 'video_to_video' && input.sourceVideoUrl) {
        body['video_url'] = input.sourceVideoUrl;
        body['match_video_length'] = false;
        body['match_input_fps'] = false;
      }
    } else {
      // Retain the legacy Wan adapter payload for already submitted jobs / older deployments.
      body['aspect_ratio'] = input.aspectRatio;
      body['resolution'] = input.resolution;
      body['frames_per_second'] = 16;
      body['num_frames'] = alignFrames(input.durationSec, 16, 4, 17, 161);
      if (input.mode === 'video_to_video' && input.sourceVideoUrl) {
        body['video_url'] = input.sourceVideoUrl;
      }
    }

    const submitUrl = `https://queue.fal.run/${input.apiModelId}`;
    assertAllowedHost(submitUrl, ['queue.fal.run']);

    const res = await fetch(submitUrl, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Key ${input.apiKey}`,
        // Disable fal's 90-day request-history payload storage. CDN media has its own
        // independent expiry policy and is downloaded into our private storage on success.
        'X-Fal-Store-IO': '0',
        // Give the app up to seven days to archive the generated MP4 locally.
        'X-Fal-Object-Lifecycle-Preference': JSON.stringify({
          expiration_duration_seconds: 7 * 24 * 60 * 60,
        }),
      },
      body: JSON.stringify(body),
      redirect: 'error',
      signal: AbortSignal.timeout(30_000),
    });

    if (!res.ok) {
      const detail = await readErrorBody(res);
      if (res.status === 402 || res.status === 403) {
        throw new Error(`fal.ai access/billing required: ${detail}`);
      }
      throw new Error(`fal.ai queue submit failed: ${detail.slice(0, 220)}`);
    }

    const queued = (await res.json()) as {
      request_id?: string;
      status_url?: string;
      response_url?: string;
    };

    if (!queued.request_id) {
      throw new Error('fal.ai did not return a request_id.');
    }

    return {
      status: 'queued',
      externalJobId: queued.request_id,
      pollUrl: queued.response_url ?? null,
    };
  },

  async poll(apiKey: string, externalJobId: string, pollUrl?: string | null): Promise<VideoPollOutput> {
    if (!pollUrl) {
      return { status: 'failed', errorMessage: 'Missing fal.ai response URL for polling.' };
    }
    const safeResponseUrl = assertAllowedHost(pollUrl, ['queue.fal.run']);
    const statusUrl = new URL(`${safeResponseUrl.toString().replace(/\/$/, '')}/status`);

    const stRes = await fetch(statusUrl, {
      method: 'GET',
      headers: { Authorization: `Key ${apiKey}` },
      redirect: 'error',
      signal: AbortSignal.timeout(15_000),
    });

    if (!stRes.ok) {
      const detail = await readErrorBody(stRes);
      return { status: 'failed', errorMessage: `fal.ai status check failed: ${detail}` };
    }

    const stData = (await stRes.json()) as { status?: string; error?: string };
    const status = (stData.status || '').toUpperCase();

    if (status === 'IN_QUEUE') return { status: 'queued' };
    if (status === 'IN_PROGRESS') return { status: 'processing' };
    if (status === 'COMPLETED') {
      const outRes = await fetch(safeResponseUrl, {
        method: 'GET',
        headers: { Authorization: `Key ${apiKey}` },
        redirect: 'error',
        signal: AbortSignal.timeout(15_000),
      });
      if (!outRes.ok) {
        return { status: 'failed', errorMessage: 'fal.ai completed job but result fetch failed.' };
      }
      const outData = (await outRes.json()) as { video?: { url?: string }; url?: string };
      const url = outData.video?.url ?? outData.url ?? null;
      if (!url) {
        return { status: 'failed', errorMessage: 'fal.ai result did not contain a video URL.' };
      }
      return { status: 'succeeded', outputVideoUrl: url };
    }

    return {
      status: 'failed',
      errorMessage: stData.error || `fal.ai job ended with status ${status || 'unknown'}.`,
    };
  },
};

// 4. Hugging Face Inference Router Adapter (synchronous binary video output)
export const huggingFaceVideoAdapter: VideoProviderAdapter = {
  id: 'huggingface',

  async submit(input: VideoSubmitInput): Promise<VideoSubmitOutput> {
    // The Hugging Face Inference Providers route wired here is the documented
    // text-to-video endpoint. Do not silently pretend to support image/video input.
    if (input.mode !== 'text_to_video') {
      throw new Error('Hugging Face Router currently supports text-to-video only in ALL AI. Choose another provider for image-to-video or video editing.');
    }

    const endpoint = `https://router.huggingface.co/hf-inference/models/${input.apiModelId}`;
    assertAllowedHost(endpoint, ['router.huggingface.co']);

    const payload: Record<string, unknown> = {
      inputs: input.prompt,
      parameters: {
        num_frames: alignFrames(input.durationSec, 24, 4, 49, 121),
      },
    };

    const res = await fetch(endpoint, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${input.apiKey}`,
      },
      body: JSON.stringify(payload),
      // Hugging Face video generation can take several minutes under load.
      redirect: 'error',
      signal: AbortSignal.timeout(300_000),
    });

    if (!res.ok) {
      const detail = await readErrorBody(res);
      if (res.status === 402) {
        throw new Error(
          'Hugging Face requires PRO or prepaid Inference Provider credits for text-to-video API calls.',
        );
      }
      if (res.status === 401 || res.status === 403) {
        throw new Error('Hugging Face rejected your token. Update it in Settings > Connected Providers.');
      }
      throw new Error(`Hugging Face video request failed: ${detail.slice(0, 220)}`);
    }

    const contentType = (res.headers.get('content-type') || '').toLowerCase();
    if (contentType.includes('application/json')) {
      const errJson = (await res.json()) as { error?: string };
      throw new Error(errJson.error || 'Hugging Face did not return video bytes.');
    }
    if (contentType && !contentType.includes('video/') && !contentType.includes('application/octet-stream')) {
      throw new Error(`Hugging Face returned an unexpected video content type: ${contentType}.`);
    }

    const buffer = await readResponseBufferLimited(
      res,
      100 * 1024 * 1024,
      'Hugging Face generated video',
    );
    return {
      status: 'succeeded',
      externalJobId: null,
      videoBuffer: buffer,
      contentType: contentType || 'video/mp4',
    };
  },
};

export function getVideoAdapter(providerId: string): VideoProviderAdapter | null {
  switch (providerId) {
    case 'siliconflow':
      return siliconFlowVideoAdapter;
    case 'replicate':
      return replicateVideoAdapter;
    case 'fal':
      return falVideoAdapter;
    case 'huggingface':
      return huggingFaceVideoAdapter;
    default:
      return null;
  }
}
