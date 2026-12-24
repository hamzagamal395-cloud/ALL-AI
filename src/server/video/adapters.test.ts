import assert from 'node:assert/strict';
import test from 'node:test';
import type { VideoAspectRatio, VideoResolution } from '../../types/video.ts';
import {
  falVideoAdapter,
  huggingFaceVideoAdapter,
  replicateVideoAdapter,
} from './adapters.ts';
import type { VideoSubmitInput } from './types.ts';

const baseInput: VideoSubmitInput = {
  apiKey: 'test-provider-key',
  apiModelId: '',
  mode: 'text_to_video',
  prompt: 'A red fox running through a snowy forest, cinematic camera movement.',
  aspectRatio: '16:9' as VideoAspectRatio,
  durationSec: 5,
  resolution: '720p' as VideoResolution,
};

async function withMockFetch<T>(
  handler: (url: string, init?: RequestInit) => Promise<Response>,
  run: () => Promise<T>,
): Promise<T> {
  const originalFetch = globalThis.fetch;
  globalThis.fetch = (async (input: RequestInfo | URL, init?: RequestInit) => {
    const url = typeof input === 'string'
      ? input
      : input instanceof URL
        ? input.toString()
        : input.url;
    return handler(url, init);
  }) as typeof fetch;

  try {
    return await run();
  } finally {
    globalThis.fetch = originalFetch;
  }
}

function parseBody(init?: RequestInit): Record<string, unknown> {
  assert.equal(typeof init?.body, 'string');
  return JSON.parse(String(init?.body)) as Record<string, unknown>;
}

test('Replicate Wan 2.2 T2V submits frames within the current provider schema', async () => {
  await withMockFetch(async (url, init) => {
    assert.equal(
      url,
      'https://api.replicate.com/v1/models/wan-video/wan-2.2-t2v-fast/predictions',
    );

    assert.equal(init?.redirect, 'error');
    const body = parseBody(init);
    const modelInput = body.input as Record<string, unknown>;
    assert.equal(modelInput.prompt, baseInput.prompt);
    assert.equal(modelInput.aspect_ratio, '16:9');
    assert.ok(Number(modelInput.num_frames) >= 81);
    assert.ok(Number(modelInput.num_frames) <= 121);
    assert.equal(modelInput.frames_per_second, 16);
    assert.equal(modelInput.resolution, '720p');

    return new Response(JSON.stringify({
      id: 'prediction-t2v',
      status: 'starting',
      urls: { get: 'https://api.replicate.com/v1/predictions/prediction-t2v' },
    }), { status: 201, headers: { 'content-type': 'application/json' } });
  }, async () => {
    const result = await replicateVideoAdapter.submit({
      ...baseInput,
      apiModelId: 'wan-video/wan-2.2-t2v-fast',
      durationSec: 7,
    });
    assert.equal(result.externalJobId, 'prediction-t2v');
    assert.equal(result.status, 'queued');
  });
});

test('Replicate Wan 2.2 I2V includes the uploaded reference image and valid frame count', async () => {
  const image = 'data:image/png;base64,iVBORw0KGgo=';
  await withMockFetch(async (_url, init) => {
    const body = parseBody(init);
    const modelInput = body.input as Record<string, unknown>;
    assert.equal(modelInput.image, image);
    assert.ok(Number(modelInput.num_frames) >= 81);
    assert.ok(Number(modelInput.num_frames) <= 121);
    return new Response(JSON.stringify({ id: 'prediction-i2v', status: 'starting' }), {
      status: 201,
      headers: { 'content-type': 'application/json' },
    });
  }, async () => {
    const result = await replicateVideoAdapter.submit({
      ...baseInput,
      apiModelId: 'wan-video/wan-2.2-i2v-fast',
      mode: 'image_to_video',
      referenceImageDataUrl: image,
    });
    assert.equal(result.externalJobId, 'prediction-i2v');
  });
});

test('fal LTX-2.5 Fast T2V sends camera motion and audio settings with the current schema', async () => {
  await withMockFetch(async (url, init) => {
    assert.equal(url, 'https://queue.fal.run/lightricks/ltx-2.5/text-to-video/fast');
    assert.equal(init?.redirect, 'error');
    assert.equal(new Headers(init?.headers).get('Authorization'), 'Key test-provider-key');
    assert.equal(new Headers(init?.headers).get('X-Fal-Store-IO'), '0');
    const lifecycle = JSON.parse(
      new Headers(init?.headers).get('X-Fal-Object-Lifecycle-Preference') || '{}',
    ) as { expiration_duration_seconds?: number };
    assert.equal(lifecycle.expiration_duration_seconds, 7 * 24 * 60 * 60);

    const body = parseBody(init);
    assert.equal(body.prompt, baseInput.prompt);
    assert.equal(body.duration, 10);
    assert.equal(body.resolution, '720p');
    assert.equal(body.aspect_ratio, '16:9');
    assert.equal(body.fps, 25);
    assert.equal(body.camera_motion, 'dolly_in');
    assert.equal(body.generate_audio, false);
    assert.equal('num_frames' in body, false);
    assert.equal('video_size' in body, false);
    assert.equal('use_multiscale' in body, false);

    return new Response(JSON.stringify({
      request_id: 'fal-t2v',
      response_url: 'https://queue.fal.run/lightricks/ltx-2.5/text-to-video/fast/requests/fal-t2v',
    }), { status: 200, headers: { 'content-type': 'application/json' } });
  }, async () => {
    const result = await falVideoAdapter.submit({
      ...baseInput,
      apiModelId: 'lightricks/ltx-2.5/text-to-video/fast',
      durationSec: 10,
      cameraMotion: 'dolly_in',
      generateAudio: false,
    });
    assert.equal(result.externalJobId, 'fal-t2v');
    assert.equal(result.status, 'queued');
  });
});

test('fal LTX-2.5 Fast I2V uploads the reference image to its CDN and sends the returned URL', async () => {
  const image = 'data:image/png;base64,iVBORw0KGgo=';
  const fileUrl = 'https://v3b.fal.media/files/b/test/reference.png';
  let callIndex = 0;

  await withMockFetch(async (url, init) => {
    callIndex += 1;

    if (callIndex === 1) {
      assert.equal(
        url,
        'https://rest.fal.ai/storage/upload/initiate?storage_type=fal-cdn-v3',
      );
      assert.equal(init?.method, 'POST');
      assert.equal(new Headers(init?.headers).get('Authorization'), 'Key test-provider-key');
      const lifecycle = JSON.parse(
        new Headers(init?.headers).get('X-Fal-Object-Lifecycle-Preference') || '{}',
      ) as { expiration_duration_seconds?: number };
      assert.equal(lifecycle.expiration_duration_seconds, 3600);

      const uploadRequest = parseBody(init);
      assert.equal(uploadRequest.content_type, 'image/png');
      assert.match(String(uploadRequest.file_name), /^all-ai-reference-[a-f0-9-]+\.png$/);

      return new Response(JSON.stringify({
        upload_url: 'https://v3b.fal.media/files/upload-token',
        file_url: fileUrl,
      }), { status: 200, headers: { 'content-type': 'application/json' } });
    }

    if (callIndex === 2) {
      assert.equal(url, 'https://v3b.fal.media/files/upload-token');
      assert.equal(init?.method, 'PUT');
      assert.equal(new Headers(init?.headers).get('Content-Type'), 'image/png');
      assert.deepEqual(
        Buffer.from(init?.body as Uint8Array),
        Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]),
      );
      return new Response(null, { status: 200 });
    }

    assert.equal(callIndex, 3);
    assert.equal(url, 'https://queue.fal.run/lightricks/ltx-2.5/image-to-video/fast');
    const body = parseBody(init);
    assert.equal(body.image_url, fileUrl);
    assert.equal(body.duration, 6);
    assert.equal(body.resolution, '720p');
    assert.equal(body.aspect_ratio, '9:16');
    assert.equal(body.fps, 25);
    assert.equal(body.generate_audio, true);
    assert.equal('num_frames' in body, false);
    assert.equal('video_size' in body, false);
    return new Response(JSON.stringify({
      request_id: 'fal-i2v',
      response_url: 'https://queue.fal.run/lightricks/ltx-2.5/image-to-video/fast/requests/fal-i2v',
    }), { status: 200, headers: { 'content-type': 'application/json' } });
  }, async () => {
    const result = await falVideoAdapter.submit({
      ...baseInput,
      apiModelId: 'lightricks/ltx-2.5/image-to-video/fast',
      mode: 'image_to_video',
      referenceImageDataUrl: image,
      aspectRatio: '9:16',
      durationSec: 6,
    });
    assert.equal(result.externalJobId, 'fal-i2v');
    assert.equal(callIndex, 3);
  });
});

test('fal image upload accepts matching JPEG and WEBP signatures', async () => {
  const fixtures = [
    { mimeType: 'image/jpeg', bytes: Buffer.from([0xff, 0xd8, 0xff, 0xd9]), extension: 'jpg' },
    { mimeType: 'image/webp', bytes: Buffer.from('RIFF0000WEBP', 'ascii'), extension: 'webp' },
  ];

  for (const fixture of fixtures) {
    let callIndex = 0;
    await withMockFetch(async (url, init) => {
      callIndex += 1;
      if (callIndex === 1) {
        assert.equal(url, 'https://rest.fal.ai/storage/upload/initiate?storage_type=fal-cdn-v3');
        const request = parseBody(init);
        assert.equal(request.content_type, fixture.mimeType);
        assert.match(String(request.file_name), new RegExp('\\.' + fixture.extension + '
  let fetchCalled = false;
  await withMockFetch(async () => {
    fetchCalled = true;
    return new Response('{}', { status: 500 });
  }, async () => {
    await assert.rejects(
      falVideoAdapter.submit({
        ...baseInput,
        apiModelId: 'lightricks/ltx-2.5/image-to-video/fast',
        mode: 'image_to_video',
        referenceImageDataUrl: 'data:image/svg+xml;base64,PHN2Zz4=',
      }),
      /valid PNG, JPEG, or WEBP/,
    );
  });
  assert.equal(fetchCalled, false);
});

test('fal image upload rejects bytes that do not match the declared image MIME type', async () => {
  let fetchCalled = false;
  await withMockFetch(async () => {
    fetchCalled = true;
    return new Response('{}', { status: 500 });
  }, async () => {
    await assert.rejects(
      falVideoAdapter.submit({
        ...baseInput,
        apiModelId: 'lightricks/ltx-2.5/image-to-video/fast',
        mode: 'image_to_video',
        referenceImageDataUrl: 'data:image/png;base64,aGVsbG8=',
      }),
      /bytes do not match the declared image\/png format/,
    );
  });
  assert.equal(fetchCalled, false);
});

test('fal image upload refuses an upload URL outside the fal CDN host', async () => {
  let callCount = 0;
  await withMockFetch(async (url) => {
    callCount += 1;
    assert.equal(url, 'https://rest.fal.ai/storage/upload/initiate?storage_type=fal-cdn-v3');
    return new Response(JSON.stringify({
      upload_url: 'https://attacker.example/upload',
      file_url: 'https://v3b.fal.media/files/reference.png',
    }), { status: 200, headers: { 'content-type': 'application/json' } });
  }, async () => {
    await assert.rejects(
      falVideoAdapter.submit({
        ...baseInput,
        apiModelId: 'lightricks/ltx-2.5/image-to-video/fast',
        mode: 'image_to_video',
        referenceImageDataUrl: 'data:image/png;base64,iVBORw0KGgo=',
      }),
      /Blocked unexpected upstream host/,
    );
  });
  assert.equal(callCount, 1);
});

test('fal LTX-2.3 V2V requires and passes a source video URL', async () => {
  const source = 'https://cdn.example.com/source.mp4';
  await withMockFetch(async (url, init) => {
    assert.equal(url, 'https://queue.fal.run/fal-ai/ltx-2.3-22b/video-to-video');
    const body = parseBody(init);
    assert.equal(body.video_url, source);
    assert.equal(body.match_video_length, false);
    assert.equal(body.match_input_fps, false);
    assert.equal(body.num_frames, 120);
    assert.equal(body.fps, 24);
    return new Response(JSON.stringify({
      request_id: 'fal-v2v',
      response_url: 'https://queue.fal.run/fal-ai/ltx-2.3-22b/video-to-video/requests/fal-v2v',
    }), { status: 200, headers: { 'content-type': 'application/json' } });
  }, async () => {
    const result = await falVideoAdapter.submit({
      ...baseInput,
      apiModelId: 'fal-ai/ltx-2.3-22b/video-to-video',
      mode: 'video_to_video',
      sourceVideoUrl: source,
    });
    assert.equal(result.externalJobId, 'fal-v2v');
  });
});

test('Replicate polling rejects API lookalike subdomains before sending the API key', async () => {
  let fetchCalled = false;
  await withMockFetch(async () => {
    fetchCalled = true;
    return new Response('{}', { status: 200 });
  }, async () => {
    await assert.rejects(
      replicateVideoAdapter.poll!(
        'test-provider-key',
        'prediction-123',
        'https://attacker.api.replicate.com/v1/predictions/prediction-123',
      ),
      /Blocked unexpected upstream host/,
    );
  });
  assert.equal(fetchCalled, false);
});

test('Replicate polling rejects credential-bearing API URLs', async () => {
  let fetchCalled = false;
  await withMockFetch(async () => {
    fetchCalled = true;
    return new Response('{}', { status: 200 });
  }, async () => {
    await assert.rejects(
      replicateVideoAdapter.poll!(
        'test-provider-key',
        'prediction-123',
        'https://attacker:secret@api.replicate.com/v1/predictions/prediction-123',
      ),
      /without embedded credentials/,
    );
  });
  assert.equal(fetchCalled, false);
});

test('Fal queue polling rejects queue lookalike subdomains before sending the API key', async () => {
  let fetchCalled = false;
  await withMockFetch(async () => {
    fetchCalled = true;
    return new Response('{}', { status: 200 });
  }, async () => {
    await assert.rejects(
      falVideoAdapter.poll!(
        'test-provider-key',
        'fal-request-123',
        'https://attacker.queue.fal.run/fal-ai/ltx-2.3-22b/text-to-video/requests/fal-request-123',
      ),
      /Blocked unexpected upstream host/,
    );
  });
  assert.equal(fetchCalled, false);
});

test('Hugging Face video adapter rejects unsupported image input before making a request', async () => {
  let fetchCalled = false;
  await withMockFetch(async () => {
    fetchCalled = true;
    return new Response('{}', { status: 500 });
  }, async () => {
    await assert.rejects(
      huggingFaceVideoAdapter.submit({
        ...baseInput,
        apiModelId: 'Wan-AI/Wan2.2-TI2V-5B',
        mode: 'image_to_video',
        referenceImageDataUrl: 'data:image/png;base64,aGVsbG8=',
      }),
      /text-to-video only/,
    );
  });
  assert.equal(fetchCalled, false);
});
));
        return new Response(JSON.stringify({
          upload_url: 'https://v3b.fal.media/files/upload-token',
          file_url: 'https://v3b.fal.media/files/reference.' + fixture.extension,
        }), { status: 200, headers: { 'content-type': 'application/json' } });
      }
      if (callIndex === 2) {
        assert.equal(init?.method, 'PUT');
        assert.equal(new Headers(init?.headers).get('Content-Type'), fixture.mimeType);
        assert.deepEqual(Buffer.from(init?.body as Uint8Array), fixture.bytes);
        return new Response(null, { status: 200 });
      }
      assert.equal(url, 'https://queue.fal.run/lightricks/ltx-2.5/image-to-video/fast');
      return new Response(JSON.stringify({
        request_id: 'fal-i2v-' + fixture.extension,
        response_url: 'https://queue.fal.run/lightricks/ltx-2.5/image-to-video/fast/requests/' + fixture.extension,
      }), { status: 200, headers: { 'content-type': 'application/json' } });
    }, async () => {
      const dataUrl = `data:${fixture.mimeType};base64,${fixture.bytes.toString('base64')}`;
      const result = await falVideoAdapter.submit({
        ...baseInput,
        apiModelId: 'lightricks/ltx-2.5/image-to-video/fast',
        mode: 'image_to_video',
        referenceImageDataUrl: dataUrl,
        durationSec: 6,
      });
      assert.equal(result.status, 'queued');
      assert.equal(callIndex, 3);
    });
  }
});

test('fal image upload rejects unsupported or malformed image data before network access', async () => {
  let fetchCalled = false;
  await withMockFetch(async () => {
    fetchCalled = true;
    return new Response('{}', { status: 500 });
  }, async () => {
    await assert.rejects(
      falVideoAdapter.submit({
        ...baseInput,
        apiModelId: 'lightricks/ltx-2.5/image-to-video/fast',
        mode: 'image_to_video',
        referenceImageDataUrl: 'data:image/svg+xml;base64,PHN2Zz4=',
      }),
      /valid PNG, JPEG, or WEBP/,
    );
  });
  assert.equal(fetchCalled, false);
});

test('fal image upload rejects bytes that do not match the declared image MIME type', async () => {
  let fetchCalled = false;
  await withMockFetch(async () => {
    fetchCalled = true;
    return new Response('{}', { status: 500 });
  }, async () => {
    await assert.rejects(
      falVideoAdapter.submit({
        ...baseInput,
        apiModelId: 'lightricks/ltx-2.5/image-to-video/fast',
        mode: 'image_to_video',
        referenceImageDataUrl: 'data:image/png;base64,aGVsbG8=',
      }),
      /bytes do not match the declared image\/png format/,
    );
  });
  assert.equal(fetchCalled, false);
});

test('fal image upload refuses an upload URL outside the fal CDN host', async () => {
  let callCount = 0;
  await withMockFetch(async (url) => {
    callCount += 1;
    assert.equal(url, 'https://rest.fal.ai/storage/upload/initiate?storage_type=fal-cdn-v3');
    return new Response(JSON.stringify({
      upload_url: 'https://attacker.example/upload',
      file_url: 'https://v3b.fal.media/files/reference.png',
    }), { status: 200, headers: { 'content-type': 'application/json' } });
  }, async () => {
    await assert.rejects(
      falVideoAdapter.submit({
        ...baseInput,
        apiModelId: 'lightricks/ltx-2.5/image-to-video/fast',
        mode: 'image_to_video',
        referenceImageDataUrl: 'data:image/png;base64,iVBORw0KGgo=',
      }),
      /Blocked unexpected upstream host/,
    );
  });
  assert.equal(callCount, 1);
});

test('fal LTX-2.3 V2V requires and passes a source video URL', async () => {
  const source = 'https://cdn.example.com/source.mp4';
  await withMockFetch(async (url, init) => {
    assert.equal(url, 'https://queue.fal.run/fal-ai/ltx-2.3-22b/video-to-video');
    const body = parseBody(init);
    assert.equal(body.video_url, source);
    assert.equal(body.match_video_length, false);
    assert.equal(body.match_input_fps, false);
    assert.equal(body.num_frames, 120);
    assert.equal(body.fps, 24);
    return new Response(JSON.stringify({
      request_id: 'fal-v2v',
      response_url: 'https://queue.fal.run/fal-ai/ltx-2.3-22b/video-to-video/requests/fal-v2v',
    }), { status: 200, headers: { 'content-type': 'application/json' } });
  }, async () => {
    const result = await falVideoAdapter.submit({
      ...baseInput,
      apiModelId: 'fal-ai/ltx-2.3-22b/video-to-video',
      mode: 'video_to_video',
      sourceVideoUrl: source,
    });
    assert.equal(result.externalJobId, 'fal-v2v');
  });
});

test('Replicate polling rejects API lookalike subdomains before sending the API key', async () => {
  let fetchCalled = false;
  await withMockFetch(async () => {
    fetchCalled = true;
    return new Response('{}', { status: 200 });
  }, async () => {
    await assert.rejects(
      replicateVideoAdapter.poll!(
        'test-provider-key',
        'prediction-123',
        'https://attacker.api.replicate.com/v1/predictions/prediction-123',
      ),
      /Blocked unexpected upstream host/,
    );
  });
  assert.equal(fetchCalled, false);
});

test('Replicate polling rejects credential-bearing API URLs', async () => {
  let fetchCalled = false;
  await withMockFetch(async () => {
    fetchCalled = true;
    return new Response('{}', { status: 200 });
  }, async () => {
    await assert.rejects(
      replicateVideoAdapter.poll!(
        'test-provider-key',
        'prediction-123',
        'https://attacker:secret@api.replicate.com/v1/predictions/prediction-123',
      ),
      /without embedded credentials/,
    );
  });
  assert.equal(fetchCalled, false);
});

test('Fal queue polling rejects queue lookalike subdomains before sending the API key', async () => {
  let fetchCalled = false;
  await withMockFetch(async () => {
    fetchCalled = true;
    return new Response('{}', { status: 200 });
  }, async () => {
    await assert.rejects(
      falVideoAdapter.poll!(
        'test-provider-key',
        'fal-request-123',
        'https://attacker.queue.fal.run/fal-ai/ltx-2.3-22b/text-to-video/requests/fal-request-123',
      ),
      /Blocked unexpected upstream host/,
    );
  });
  assert.equal(fetchCalled, false);
});

test('Hugging Face video adapter rejects unsupported image input before making a request', async () => {
  let fetchCalled = false;
  await withMockFetch(async () => {
    fetchCalled = true;
    return new Response('{}', { status: 500 });
  }, async () => {
    await assert.rejects(
      huggingFaceVideoAdapter.submit({
        ...baseInput,
        apiModelId: 'Wan-AI/Wan2.2-TI2V-5B',
        mode: 'image_to_video',
        referenceImageDataUrl: 'data:image/png;base64,aGVsbG8=',
      }),
      /text-to-video only/,
    );
  });
  assert.equal(fetchCalled, false);
});
