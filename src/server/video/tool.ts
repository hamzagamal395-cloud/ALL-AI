import { VIDEO_MODELS, VIDEO_MODEL_MAP, estimateVideoCost, estimateVideoCostForClipDurations, getClipPlan } from '../../data/videoCatalog.ts';
import { createVideoJobRow, updateVideoJobRow } from '../../db/videoJobs.ts';
import type { ProviderId, ThirdPartyProviderId } from '../../types/ecosystem.ts';
import type { VideoAspectRatio, VideoJobRecord, VideoMode, VideoResolution } from '../../types/video.ts';
import { getProviderAdapter } from '../providers/registry.ts';
import { getVideoAdapter } from './adapters.ts';
import { enhanceVideoPrompt } from './promptEnhancer.ts';
import { buildStitchPrompt, encodeStitchEnvelope, parseStitchEnvelope } from './stitcher.ts';
import {
  createSignedMediaToken,
  downloadRemoteVideoBuffer,
  isSafeRemoteVideoUrl,
  saveVideoBuffer,
} from './storage.ts';

export type VideoIntentType = 'none' | 'capability_inquiry' | 'generate_video';

export interface VideoIntentAnalysis {
  intent: VideoIntentType;
  language: string;
  cleanedPrompt: string;
  preferredMode: VideoMode;
  aspectRatio: VideoAspectRatio;
  durationSec: number;
  confidenceNote: string;
}

const VIDEO_INTENT_SCHEMA = {
  type: 'object',
  properties: {
    intent: {
      type: 'string',
      enum: ['none', 'capability_inquiry', 'generate_video'],
      description:
        'none if unrelated to making/editing videos; capability_inquiry if asking whether the AI can make videos (e.g. "بتعرف تعمل فيديوهات؟", "can you generate videos?"); generate_video if actually asking to create/render a specific video now.',
    },
    language: {
      type: 'string',
      description: 'ISO/name of the user language, e.g. Arabic, English, French.',
    },
    cleanedPrompt: {
      type: 'string',
      description: 'English visual description of the requested video if intent is generate_video.',
    },
    preferredMode: {
      type: 'string',
      enum: ['text_to_video', 'image_to_video', 'video_to_video', 'extend'],
    },
    aspectRatio: {
      type: 'string',
      enum: ['16:9', '9:16', '1:1'],
    },
    durationSec: {
      type: 'integer',
    },
    confidenceNote: {
      type: 'string',
      description: 'Short rationale for routing.',
    },
  },
  required: [
    'intent',
    'language',
    'cleanedPrompt',
    'preferredMode',
    'aspectRatio',
    'durationSec',
    'confidenceNote',
  ],
};

// Fast multilingual heuristic pre-check avoids extra latency on non-video chats
const VIDEO_KEYWORD_RE =
  /video|clip|footage|animation|animate|reel|tiktok|movie|mp4|t2v|i2v|text-to-video|image-to-video|فيديو|فيديوهات|فديو|مقطع|كليب|تحريك|انيميشن|vidéo|vídeo/i;

export async function detectVideoIntent(
  prompt: string,
  plannerTarget?: { providerId: ProviderId; modelId: string; apiKey?: string },
): Promise<VideoIntentAnalysis> {
  if (!VIDEO_KEYWORD_RE.test(prompt)) {
    return {
      intent: 'none',
      language: 'English',
      cleanedPrompt: '',
      preferredMode: 'text_to_video',
      aspectRatio: '16:9',
      durationSec: 5,
      confidenceNote: 'No video keywords detected.',
    };
  }

  try {
    const planner = getProviderAdapter(plannerTarget?.providerId ?? 'gemini');
    const res = await planner.generate({
      modelId: plannerTarget?.modelId ?? 'gemini-3.5-flash-lite',
      apiKey: plannerTarget?.apiKey,
      prompt: `Classify whether this user message asks about AI video generation capabilities or requests generating an actual video clip right now. Works in ANY language (Arabic, English, etc.).

Examples:
- "بتعرف تعمل فيديوهات؟" -> capability_inquiry, language Arabic
- "Do you make videos?" -> capability_inquiry, language English
- "اعمل لي فيديو عن قطة بتمشي على القمر" -> generate_video, language Arabic, cleanedPrompt "A cat walking on the moon, cinematic lighting"
- "Generate a 15s cinematic drone shot of Tokyo at night" -> generate_video, language English, durationSec 15
- "Explain how video codecs like H.264 work" -> none

User message:
${prompt}`,
      jsonSchema: VIDEO_INTENT_SCHEMA,
    });

    const parsed = JSON.parse(res.text.trim()) as VideoIntentAnalysis;
    return {
      intent:
        parsed.intent === 'generate_video' || parsed.intent === 'capability_inquiry'
          ? parsed.intent
          : 'none',
      language: parsed.language || 'English',
      cleanedPrompt: parsed.cleanedPrompt || prompt,
      preferredMode:
        parsed.preferredMode === 'image_to_video' ||
        parsed.preferredMode === 'video_to_video' ||
        parsed.preferredMode === 'extend'
          ? parsed.preferredMode
          : 'text_to_video',
      aspectRatio: (['16:9', '9:16', '1:1'].includes(parsed.aspectRatio)
        ? parsed.aspectRatio
        : '16:9') as VideoAspectRatio,
      durationSec: Number.isFinite(parsed.durationSec)
        ? Math.max(3, Math.min(60, parsed.durationSec))
        : 5,
      confidenceNote: parsed.confidenceNote || 'Classified by Central AI Brain.',
    };
  } catch {
    return {
      intent: 'none',
      language: 'English',
      cleanedPrompt: '',
      preferredMode: 'text_to_video',
      aspectRatio: '16:9',
      durationSec: 5,
      confidenceNote: 'Intent classifier unavailable.',
    };
  }
}

export function serializeJobRow(row: {
  id: string;
  userId: number;
  providerId: string;
  modelId: string;
  modelName: string;
  mode: string;
  prompt: string;
  enhancedPrompt: string | null;
  style: string | null;
  aspectRatio: string;
  durationSec: number;
  resolution: string;
  status: string;
  externalJobId: string | null;
  outputVideoUrl: string | null;
  localFilename: string | null;
  errorMessage: string | null;
  createdAt: Date;
  updatedAt: Date;
}): VideoJobRecord {
  let playableUrl: string | null = null;
  if (row.localFilename) {
    const token = createSignedMediaToken(row.id, row.userId);
    playableUrl = `/api/video/media/${encodeURIComponent(row.id)}?t=${encodeURIComponent(token)}`;
  } else if (row.outputVideoUrl && isSafeRemoteVideoUrl(row.outputVideoUrl)) {
    playableUrl = row.outputVideoUrl;
  }

  const stitch = parseStitchEnvelope(row.externalJobId);
  const spec = VIDEO_MODEL_MAP[row.modelId];
  const resolution = row.resolution as VideoResolution;
  const cost = spec
    ? stitch
      ? estimateVideoCostForClipDurations(spec, stitch.clips.map((clip) => clip.durationSec), resolution)
      : estimateVideoCost(spec, row.durationSec, resolution)
    : null;

  return {
    id: row.id,
    providerId: row.providerId,
    modelId: row.modelId,
    modelName: row.modelName,
    mode: row.mode as VideoMode,
    prompt: row.prompt,
    enhancedPrompt: row.enhancedPrompt,
    style: row.style,
    aspectRatio: row.aspectRatio as VideoAspectRatio,
    durationSec: row.durationSec,
    resolution,
    status: row.status as VideoJobRecord['status'],
    externalJobId: stitch ? null : row.externalJobId,
    videoUrl: playableUrl,
    hasLocalFile: Boolean(row.localFilename),
    errorMessage: row.errorMessage,
    clipCount: stitch ? stitch.clips.length : 1,
    completedClips: stitch
      ? stitch.clips.filter((c) => c.status === 'succeeded').length
      : row.status === 'succeeded'
        ? 1
        : 0,
    isStitched: Boolean(stitch && stitch.clips.length > 1),
    estimatedCostUsd: cost?.usd ?? null,
    costLabel: cost?.label,
    createdAt: row.createdAt.toISOString(),
    updatedAt: row.updatedAt.toISOString(),
  };
}

export interface VideoToolExecutionResult {
  handled: boolean;
  responseText: string;
  rationale: string;
  videoJob?: VideoJobRecord | null;
  executedModelId: string;
  executedModelName: string;
  executedProviderId: 'gemini' | ThirdPartyProviderId;
  latencyMs: number;
  inputTokensEst: number;
  outputTokensEst: number;
  status: 'completed' | 'unconfigured' | 'error';
  actionLinks?: { label: string; target: 'video' | 'settings' }[];
}

export async function runVideoToolFromChat(params: {
  userPrompt: string;
  analysis: VideoIntentAnalysis;
  userId?: number;
  decryptedKeys: Map<ThirdPartyProviderId, string>;
}): Promise<VideoToolExecutionResult> {
  const started = Date.now();
  const connectedVideoProviders = VIDEO_MODELS.filter(
    (m) =>
      m.providerId &&
      m.providerId !== 'gemini' &&
      params.decryptedKeys.has(m.providerId as ThirdPartyProviderId),
  );

  // Chat messages do not have a dedicated per-generation billing confirmation control.
  // Therefore, automatic chat dispatch is restricted to truly zero-cost hosted models.
  // Trial-credit and paid models remain available from Video Studio, where each job
  // requires an explicit one-time confirmation enforced again by the backend.
  const chatSafeVideoProviders = connectedVideoProviders.filter(
    (m) => m.pricingTier === 'completely_free',
  );

  const preferredModel =
    chatSafeVideoProviders.find((m) => m.supportedModes.includes(params.analysis.preferredMode)) ??
    chatSafeVideoProviders.find((m) => m.supportedModes.includes('text_to_video')) ??
    null;

  // Case 1: Actual generation request + connected video provider + authenticated user
  if (
    params.analysis.intent === 'generate_video' &&
    preferredModel &&
    preferredModel.providerId &&
    preferredModel.apiModelId &&
    typeof params.userId === 'number'
  ) {
    const providerId = preferredModel.providerId as ThirdPartyProviderId;
    const apiKey = params.decryptedKeys.get(providerId);
    const adapter = getVideoAdapter(providerId);

    if (apiKey && adapter) {
      try {
        const enhanced = await enhanceVideoPrompt({
          prompt: params.analysis.cleanedPrompt || params.userPrompt,
          mode: params.analysis.preferredMode,
          connectedProviderIds: [providerId],
        });

        const modelSpec = VIDEO_MODEL_MAP[preferredModel.id] ?? preferredModel;
        const aspect = modelSpec.aspectRatios.includes(params.analysis.aspectRatio)
          ? params.analysis.aspectRatio
          : modelSpec.aspectRatios[0];
        const duration = modelSpec.durationsSec.reduce((best, curr) =>
          Math.abs(curr - params.analysis.durationSec) <
          Math.abs(best - params.analysis.durationSec)
            ? curr
            : best,
        );
        const resolution = modelSpec.resolutions[0];
        const effectiveMode = modelSpec.supportedModes.includes(params.analysis.preferredMode)
          ? params.analysis.preferredMode
          : 'text_to_video';
        const clipPlan = getClipPlan(modelSpec, duration);

        let row;
        if (clipPlan.isStitched && adapter.poll) {
          const submittedClips = await Promise.all(
            clipPlan.clipDurations.map(async (clipDur, idx) => {
              const clipOut = await adapter.submit({
                apiKey,
                apiModelId: modelSpec.apiModelId!,
                mode: effectiveMode,
                prompt: buildStitchPrompt(enhanced.enhancedPrompt, idx, clipPlan.clips),
                aspectRatio: aspect,
                durationSec: clipDur,
                resolution,
              });
              return {
                index: idx,
                durationSec: clipDur,
                externalJobId: clipOut.externalJobId,
                pollUrl: clipOut.pollUrl ?? null,
                status: clipOut.status,
                outputVideoUrl: clipOut.outputVideoUrl ?? null,
                errorMessage: clipOut.errorMessage ?? null,
              };
            }),
          );

          row = await createVideoJobRow({
            userId: params.userId,
            providerId,
            modelId: modelSpec.id,
            modelName: modelSpec.name,
            mode: effectiveMode,
            prompt: params.userPrompt,
            enhancedPrompt: enhanced.enhancedPrompt,
            style: enhanced.recommendedStyle,
            aspectRatio: aspect,
            durationSec: duration,
            resolution,
            status: submittedClips.some((c) => c.status === 'failed') ? 'failed' : 'queued',
            externalJobId: encodeStitchEnvelope(submittedClips),
            pollUrl: null,
            outputVideoUrl: null,
            errorMessage: submittedClips.find((c) => c.errorMessage)?.errorMessage ?? null,
          });
        } else {
          const submitted = await adapter.submit({
            apiKey,
            apiModelId: modelSpec.apiModelId!,
            mode: effectiveMode,
            prompt: enhanced.enhancedPrompt,
            aspectRatio: aspect,
            durationSec: duration,
            resolution,
          });

          row = await createVideoJobRow({
            userId: params.userId,
            providerId,
            modelId: modelSpec.id,
            modelName: modelSpec.name,
            mode: effectiveMode,
            prompt: params.userPrompt,
            enhancedPrompt: enhanced.enhancedPrompt,
            style: enhanced.recommendedStyle,
            aspectRatio: aspect,
            durationSec: duration,
            resolution,
            status: submitted.status,
            externalJobId: submitted.externalJobId,
            pollUrl: submitted.pollUrl ?? null,
            outputVideoUrl: submitted.outputVideoUrl ?? null,
            errorMessage: submitted.errorMessage ?? null,
          });

          if (submitted.videoBuffer) {
            const filename = await saveVideoBuffer(row.id, submitted.videoBuffer);
            const updated = await updateVideoJobRow(params.userId, row.id, {
              localFilename: filename,
              status: 'succeeded',
            });
            if (updated) row = updated;
          } else if (submitted.status === 'succeeded' && submitted.outputVideoUrl) {
            try {
              const outputHosts =
                providerId === 'replicate'
                  ? ['replicate.delivery']
                  : providerId === 'fal'
                    ? ['fal.media']
                    : [];
              if (outputHosts.length === 0) {
                throw new Error('No trusted archival host is configured for this provider.');
              }
              const downloaded = await downloadRemoteVideoBuffer(
                submitted.outputVideoUrl,
                outputHosts,
              );
              const filename = await saveVideoBuffer(row.id, downloaded.buffer);
              const updated = await updateVideoJobRow(params.userId, row.id, {
                localFilename: filename,
                outputVideoUrl: null,
                status: 'succeeded',
              });
              if (updated) row = updated;
            } catch (downloadError) {
              console.warn(
                'Video tool rendered successfully but could not cache the output locally:',
                downloadError,
              );
            }
          }
        }

        const latencyMs = Date.now() - started;

        const job = serializeJobRow(row);
        const isArabic = params.analysis.language.toLowerCase().includes('arab');
        const stitchNoteEn = clipPlan.isStitched
          ? ` (${clipPlan.clips} × ${clipPlan.clipDurations[0]}s clips stitched into ${duration}s via ffmpeg)`
          : ` (${duration}s native)`;
        const stitchNoteAr = clipPlan.isStitched
          ? ` (${clipPlan.clips} مقاطع × ${clipPlan.clipDurations[0]} ثوانٍ مدمجة في ${duration} ثانية)`
          : ` (${duration} ثانية مباشرة)`;

        const reply = isArabic
          ? `تم إرسال طلب توليد الفيديو بنجاح عبر **${modelSpec.name}** (${providerId})${stitchNoteAr}. يتم تتبع حالة المهمة تلقائياً وسيظهر الفيديو القابل للتشغيل والتحميل هنا مباشرة فور اكتماله.\n\n**الوصف المحسّن:** ${enhanced.enhancedPrompt}`
          : `Your video generation job has been submitted to **${modelSpec.name}** (${providerId})${stitchNoteEn}. Progress is tracked live below, and the playable MP4 with download will appear right here as soon as rendering finishes.\n\n**Enhanced Prompt:** ${enhanced.enhancedPrompt}`;

        return {
          handled: true,
          responseText: reply,
          rationale: `Automatically routed to Video Generation Tool (${modelSpec.name} via ${providerId}${clipPlan.isStitched ? `, ${clipPlan.clips}-clip stitch` : ''}).`,
          videoJob: job,
          executedModelId: modelSpec.apiModelId!,
          executedModelName: modelSpec.name,
          executedProviderId: providerId,
          latencyMs,
          inputTokensEst: Math.ceil(enhanced.enhancedPrompt.length / 4),
          outputTokensEst: Math.ceil(reply.length / 4),
          status: row.status === 'failed' ? 'error' : 'completed',
          actionLinks: [{ label: 'Open Video Studio', target: 'video' }],
        };
      } catch (err) {
        const msg = err instanceof Error ? err.message : 'Video provider call failed.';
        return {
          handled: true,
          responseText: `The Video Generation Tool attempted to run **${preferredModel.name}** (${providerId}), but the provider returned an error:\n\n> ${msg}\n\nCheck your API key, credits, or quota in **Settings → Connected Providers**, or open **Video Studio** to choose another model.`,
          rationale: `Video tool invocation attempted on ${preferredModel.name} but upstream returned an error.`,
          executedModelId: preferredModel.apiModelId,
          executedModelName: preferredModel.name,
          executedProviderId: providerId,
          latencyMs: Date.now() - started,
          inputTokensEst: 0,
          outputTokensEst: 0,
          status: 'error',
          actionLinks: [
            { label: 'Open Video Studio', target: 'video' },
            { label: 'Connected Providers', target: 'settings' },
          ],
        };
      }
    }
  }

  // Case 2: Capability inquiry OR generate_video when NO video API key is connected yet
  const connectedNames =
    connectedVideoProviders.length > 0
      ? connectedVideoProviders.map((m) => `${m.name} (${m.providerId})`).join(', ')
      : 'None connected yet';

  const gemini = getProviderAdapter('gemini');
  const statusReport = await gemini.generate({
    modelId: 'gemini-helium',
    systemInstruction: `You are the Central AI Brain of ALL AI. Reply concisely and directly in the EXACT language the user wrote in (if they wrote Arabic, reply in natural Arabic; if English, reply in English).

CRITICAL FACTS about this platform right now:
- ALL AI DOES have a real built-in **Video Studio & Video Generation Tool** supporting Text-to-Video, Image-to-Video, Video-to-Video, async job polling, live MP4 preview, and download.
- NEVER claim you can only write scripts, storyboards, or prompts.
- Currently connected live video providers for this user: ${connectedNames}.
- Available video provider integrations in ALL AI:
  1. **SiliconFlow** (Wan 2.2 T2V / I2V) — Free promotional signup credits may cover initial test clips; pay-as-you-go afterward. Requires API key in Settings.
  2. **Replicate** (Wan 2.2 Fast, LTX-Video) — Strict limited sandbox; reliable API calls require prepaid credits. Requires API key in Settings.
  3. **Hugging Face Router** (Wan 2.2 TI2V 5B) — Free HF accounts no longer include monthly video credits (requires PRO or prepaid credits). Requires token in Settings.
  4. **fal.ai** (LTX-Video, Wan Video-to-Video) — Paid pay-as-you-go only. Requires API key in Settings.
  5. **Google Gemini Omni 1.2 Flash** (built-in SDK, supports Text-to-Video, Image-to-Video, Editing, Extension) — Paid-only; **not activated** without the user's explicit approval.
  6. **Pollinations.ai** — Verified live: video endpoints currently charge paid Pollen credits per video (not free zero-auth).
  7. **Self-hosted open-source** (HunyuanVideo / CogVideoX) — Completely free software on the user's own local GPU (16–24GB+ VRAM), no free hosted API.
- User signed in status: ${typeof params.userId === 'number' ? 'Signed in' : 'Not signed in (Guest)'}.
- Never launch a provider that may consume promotional credits or incur charges directly from chat. Chat has no explicit per-generation billing-confirmation UI. Send users to **Video Studio** for those models, where the backend requires a one-time confirmation for every generation.
- Clearly distinguish a provider key being connected from a model being free. Promotional credits are not unlimited free access, and providers may charge after credits expire.
- If no genuinely zero-cost hosted video provider is connected, explain that chat cannot launch a video job without per-job confirmation and direct the user to **Video Studio**.
- Be honest, brief, clear, and helpful.`,
    prompt: params.userPrompt,
  });

  return {
    handled: true,
    responseText: statusReport.text,
    rationale:
      chatSafeVideoProviders.length > 0
        ? `Video capability check — zero-cost hosted providers available in chat: ${chatSafeVideoProviders.map((m) => `${m.name} (${m.providerId})`).join(', ')}.`
        : `Video request detected. Connected video providers: ${connectedNames}. These providers may consume credits or incur charges, so launch them from Video Studio with one-time per-generation confirmation.`,
    executedModelId: statusReport.modelId,
    executedModelName: 'Central AI Video Router',
    executedProviderId: 'gemini',
    latencyMs: Date.now() - started,
    inputTokensEst: statusReport.inputTokensEst,
    outputTokensEst: statusReport.outputTokensEst,
    status: chatSafeVideoProviders.length > 0 ? 'completed' : 'unconfigured',
    actionLinks: [
      { label: 'Open Video Studio', target: 'video' },
      { label: 'Connect Video Provider Key', target: 'settings' },
    ],
  };
}
