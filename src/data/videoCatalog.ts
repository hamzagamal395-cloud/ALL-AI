import type {
  VideoCostCalculation,
  VideoModelSpec,
  VideoResolution,
} from '../types/video.ts';

export const VIDEO_STYLES = [
  'Cinematic',
  'Photorealistic',
  'Documentary',
  'Editorial Studio',
  '3D Animation',
  'Anime',
  'Stop Motion',
  'Minimalist Product',
  'Architectural',
  'Sci-Fi Noir',
] as const;

export const VIDEO_MODELS: VideoModelSpec[] = [
  {
    id: 'siliconflow-wan-2.2-t2v',
    name: 'Wan 2.2 T2V (A14B)',
    vendor: 'Alibaba via SiliconFlow',
    providerId: 'siliconflow',
    apiModelId: 'Wan-AI/Wan2.2-T2V-A14B',
    pricingTier: 'free_credits',
    pricingNote:
      'SiliconFlow promotional signup credits may cover initial clips; flat-fee pay-as-you-go afterward (~$0.29 per 5s clip).',
    pricingEstimate: {
      type: 'per_clip',
      byResolution: { '480p': 0.29, '720p': 0.29 },
      unitLabel: '$0.29 / 5s clip',
      note: 'Flat per-clip billing from SiliconFlow (Wan 2.2 A14B). Multi-clip stitched videos bill per generated 5s segment.',
    },
    description:
      'Mixture-of-Experts open-weight text-to-video model delivering strong prompt adherence and natural motion dynamics.',
    supportedModes: ['text_to_video'],
    aspectRatios: ['16:9', '9:16', '1:1'],
    nativeDurationsSec: [5],
    durationsSec: [5, 10, 15, 20],
    maxNativeDurationSec: 5,
    fps: 16,
    supportsMultiClipStitch: true,
    stitchClipDurationSec: 5,
    durationNote:
      'SiliconFlow caps single Wan 2.2 API clips at 5s natively. Durations of 10s–20s generate multiple 5s scene segments and stitch them into one continuous MP4 with ffmpeg.',
    resolutions: ['480p', '720p'],
    requiresApiKey: true,
    requiresPaidApproval: false,
    supportsAsyncPolling: true,
    directUrl: 'https://cloud.siliconflow.com/',
    openSource: true,
  },
  {
    id: 'siliconflow-wan-2.2-i2v',
    name: 'Wan 2.2 I2V (A14B)',
    vendor: 'Alibaba via SiliconFlow',
    providerId: 'siliconflow',
    apiModelId: 'Wan-AI/Wan2.2-I2V-A14B',
    pricingTier: 'free_credits',
    pricingNote:
      'SiliconFlow promotional signup credits may cover initial clips; flat-fee pay-as-you-go afterward (~$0.29 per 5s clip).',
    pricingEstimate: {
      type: 'per_clip',
      byResolution: { '480p': 0.29, '720p': 0.29 },
      unitLabel: '$0.29 / 5s clip',
      note: 'Flat per-clip billing from SiliconFlow (Wan 2.2 I2V A14B).',
    },
    description:
      'Open-weight image-to-video model animating reference frames with smooth subject and camera motion.',
    supportedModes: ['image_to_video'],
    aspectRatios: ['16:9', '9:16', '1:1'],
    nativeDurationsSec: [5],
    durationsSec: [5],
    maxNativeDurationSec: 5,
    fps: 16,
    supportsMultiClipStitch: false,
    durationNote:
      'Native single-clip cap is 5s on SiliconFlow serverless I2V. Multi-clip blind stitching is disabled for single-image animation so clips do not repeat the opening frame.',
    resolutions: ['480p', '720p'],
    requiresApiKey: true,
    requiresPaidApproval: false,
    supportsAsyncPolling: true,
    directUrl: 'https://cloud.siliconflow.com/',
    openSource: true,
  },
  {
    id: 'replicate-wan-2.2-fast',
    name: 'Wan 2.2 Fast',
    vendor: 'Alibaba via Replicate',
    providerId: 'replicate',
    apiModelId: 'wan-video/wan-2.2-t2v-fast',
    pricingTier: 'limited_free_tier',
    pricingNote:
      'Replicate trial sandbox has strict caps; API calls bill per second of output (~$0.05/s at 480p, ~$0.09/s at 720p).',
    pricingEstimate: {
      type: 'per_second',
      byResolution: { '480p': 0.05, '720p': 0.09 },
      unitLabel: '~$0.05–$0.09 / sec',
      note: 'Estimated from Replicate Wan 2.2 Fast per-second pricing at 16fps; actual charges depend on GPU runtime.',
    },
    description:
      'Accelerated open-source text-to-video endpoint on Replicate with adjustable frame count and async prediction polling.',
    supportedModes: ['text_to_video'],
    aspectRatios: ['16:9', '9:16'],
    nativeDurationsSec: [3, 4, 5, 6, 8],
    durationsSec: [3, 4, 5, 6, 8, 10, 15],
    maxNativeDurationSec: 8,
    fps: 16,
    supportsMultiClipStitch: true,
    stitchClipDurationSec: 5,
    durationNote:
      'Supports 3s–8s natively via num_frames (81 frames @ 16fps ≈ 5s optimal; up to 129 frames ≈ 8s). 10s and 15s stitch 5s clips seamlessly via ffmpeg.',
    resolutions: ['480p', '720p'],
    requiresApiKey: true,
    requiresPaidApproval: false,
    supportsAsyncPolling: true,
    directUrl: 'https://replicate.com/wan-video/wan-2.2-t2v-fast',
    openSource: true,
  },
  {
    id: 'replicate-ltx-video',
    name: 'LTX-Video',
    vendor: 'Lightricks via Replicate',
    providerId: 'replicate',
    apiModelId: 'lightricks/ltx-video',
    pricingTier: 'limited_free_tier',
    pricingNote:
      'Fast GPU compute on Replicate (~$0.02–$0.03/s estimate); requires prepaid balance after any trial allowance.',
    pricingEstimate: {
      type: 'per_second',
      byResolution: { '480p': 0.02, '720p': 0.03 },
      unitLabel: '~$0.02–$0.03 / sec',
      note: 'Approximate compute-based estimate for discrete LTX-Video frame steps at 24fps.',
    },
    description:
      'High-speed latent diffusion video model supporting discrete native lengths up to ~11s (257 frames @ 24fps).',
    supportedModes: ['text_to_video', 'image_to_video'],
    aspectRatios: ['16:9', '9:16', '1:1'],
    nativeDurationsSec: [4, 5, 7, 8, 9, 11],
    durationsSec: [4, 5, 7, 8, 9, 11],
    maxNativeDurationSec: 11,
    fps: 24,
    supportsMultiClipStitch: false,
    durationNote:
      'Replicate LTX-Video requires exact discrete frame counts (97, 129, 161, 193, 225, 257 frames @ 24fps → ~4s, 5s, 7s, 8s, 9s, 11s).',
    resolutions: ['480p', '720p'],
    requiresApiKey: true,
    requiresPaidApproval: false,
    supportsAsyncPolling: true,
    directUrl: 'https://replicate.com/lightricks/ltx-video',
    openSource: true,
  },
  {
    id: 'hf-wan-2.2-ti2v',
    name: 'Wan 2.2 TI2V (5B)',
    vendor: 'Hugging Face Router',
    providerId: 'huggingface',
    apiModelId: 'Wan-AI/Wan2.2-TI2V-5B',
    pricingTier: 'paid_only',
    pricingNote:
      'Free HF accounts include no monthly video Inference credits; requires HF PRO ($2/mo credit) or prepaid balance.',
    pricingEstimate: {
      type: 'per_clip',
      byResolution: { '720p': 0.15 },
      unitLabel: '~$0.15 / clip est.',
      note: 'Estimated Hugging Face Inference Provider compute charge; actual billing depends on the routed backend.',
    },
    description:
      'Unified 5B text-to-video model routed through the Hugging Face Inference Providers text-to-video endpoint.',
    // The current HF Router adapter implements the documented text-to-video task only.
    // Keep Image-to-Video hidden until an image-input request is verified end to end.
    supportedModes: ['text_to_video'],
    aspectRatios: ['16:9', '9:16', '1:1'],
    nativeDurationsSec: [3, 4, 5],
    durationsSec: [3, 4, 5],
    maxNativeDurationSec: 5,
    fps: 24,
    supportsMultiClipStitch: false,
    durationNote:
      'The Wan2.2-TI2V-5B model card specifies 24fps. The current Inference Providers text-to-video adapter caps requests at 121 frames (about 5 seconds at 24fps).',
    resolutions: ['720p'],
    requiresApiKey: true,
    requiresPaidApproval: false,
    supportsAsyncPolling: false,
    directUrl: 'https://huggingface.co/Wan-AI/Wan2.2-TI2V-5B',
    openSource: true,
  },
  {
    id: 'fal-ltx-video',
    name: 'LTX-Video (fal.ai)',
    vendor: 'Lightricks via fal.ai',
    providerId: 'fal',
    apiModelId: 'fal-ai/ltx-video',
    pricingTier: 'paid_only',
    pricingNote:
      'Pay-as-you-go billing on fal.ai (~$0.06/s at 480p, ~$0.08/s at 720p). No automatic free tier.',
    pricingEstimate: {
      type: 'per_second',
      byResolution: { '480p': 0.06, '720p': 0.08 },
      unitLabel: '~$0.06–$0.08 / sec',
      note: 'Estimated per-second output billing on fal.ai queue endpoints.',
    },
    description:
      'Low-latency hosted LTX-Video endpoint with async queue polling and extended num_frames control up to 20s.',
    supportedModes: ['text_to_video', 'image_to_video'],
    aspectRatios: ['16:9', '9:16', '1:1'],
    nativeDurationsSec: [3, 5, 8, 10, 12, 15, 20],
    durationsSec: [3, 5, 8, 10, 12, 15, 20],
    maxNativeDurationSec: 20,
    fps: 24,
    supportsMultiClipStitch: false,
    durationNote:
      'Supports up to 20s natively via frame_rate=24 and num_frames aligned to the 8k+1 grid. Longer durations consume higher VRAM and queue time.',
    resolutions: ['480p', '720p'],
    requiresApiKey: true,
    requiresPaidApproval: false,
    supportsAsyncPolling: true,
    directUrl: 'https://fal.ai/models/fal-ai/ltx-video',
    openSource: true,
  },
  {
    id: 'fal-wan-v2v',
    name: 'Wan Video-to-Video (fal.ai)',
    vendor: 'Alibaba via fal.ai',
    providerId: 'fal',
    apiModelId: 'fal-ai/wan/v2.2-a14b/video-to-video',
    pricingTier: 'paid_only',
    pricingNote:
      'Pay-as-you-go billing on fal.ai (~$0.05/s at 480p, ~$0.10/s at 720p). Requires API key and prepaid balance.',
    pricingEstimate: {
      type: 'per_second',
      byResolution: { '480p': 0.05, '720p': 0.1 },
      unitLabel: '~$0.05–$0.10 / sec',
      note: 'Estimated per-second billing for Wan 2.2 A14B video-to-video on fal.ai.',
    },
    description:
      'Transform existing video clips with new styles, lighting, and guided motion prompts up to 15s natively.',
    supportedModes: ['video_to_video'],
    aspectRatios: ['16:9', '9:16', '1:1'],
    nativeDurationsSec: [5, 8, 10, 15],
    durationsSec: [5, 8, 10, 15],
    maxNativeDurationSec: 15,
    fps: 16,
    supportsMultiClipStitch: false,
    durationNote:
      'Native Wan 2.2 V2V queue supports 5s–15s output clips depending on source video length and selected resolution.',
    resolutions: ['480p', '720p'],
    requiresApiKey: true,
    requiresPaidApproval: false,
    supportsAsyncPolling: true,
    directUrl: 'https://fal.ai/',
    openSource: true,
  },
  {
    id: 'gemini-omni-1.2-flash',
    name: 'Gemini Omni 1.2 Flash',
    vendor: 'Google',
    providerId: 'gemini',
    apiModelId: 'gemini-omni-1.2-flash',
    pricingTier: 'paid_only',
    pricingNote:
      'Paid-only billing-enabled Gemini API key required (~$0.0695/s at 720p, ~$0.1043/s at 1080p). Not activated without your explicit approval.',
    pricingEstimate: {
      type: 'per_second',
      byResolution: { '720p': 0.0695, '1080p': 0.1043 },
      unitLabel: '$0.070–$0.104 / sec',
      note: 'Verified Gemini Omni 1.2 Flash video rates. This model remains disabled until explicitly approved.',
    },
    description:
      'Multimodal video engine supporting native 3s–15s clips in 1-second increments, editing, and multi-turn video extension.',
    supportedModes: ['text_to_video', 'image_to_video', 'video_to_video', 'extend'],
    aspectRatios: ['16:9', '9:16'],
    nativeDurationsSec: [3, 4, 5, 6, 7, 8, 9, 10, 11, 12, 13, 14, 15],
    durationsSec: [3, 4, 5, 6, 7, 8, 9, 10, 11, 12, 13, 14, 15],
    maxNativeDurationSec: 15,
    fps: 24,
    supportsMultiClipStitch: false,
    durationNote:
      'Supports every 1-second duration from 3s to 15s natively (default 10s), plus multi-turn extension via previous_interaction_id.',
    resolutions: ['720p', '1080p'],
    requiresApiKey: false,
    requiresPaidApproval: true,
    supportsAsyncPolling: false,
    directUrl: 'https://ai.google.dev/gemini-api/docs',
    openSource: false,
  },
  {
    id: 'local-hunyuan-video',
    name: 'HunyuanVideo / CogVideoX (Self-Host)',
    vendor: 'Open Source',
    providerId: null,
    apiModelId: null,
    pricingTier: 'completely_free',
    pricingNote:
      '100% free open weights with no API fees — requires your own local GPU (16–24GB+ VRAM) via ComfyUI or diffusers.',
    pricingEstimate: {
      type: 'local_free',
      byResolution: { '480p': 0, '720p': 0 },
      unitLabel: '$0.00 (local GPU)',
      note: 'No cloud API cost; generation speed and max clip length depend on local GPU VRAM.',
    },
    description:
      'Run flagship open-weight video generation locally with zero cloud usage limits or watermarks.',
    supportedModes: ['text_to_video', 'image_to_video'],
    aspectRatios: ['16:9', '9:16', '1:1'],
    nativeDurationsSec: [4, 5, 6, 8, 10],
    durationsSec: [4, 5, 6, 8, 10],
    maxNativeDurationSec: 10,
    fps: 24,
    supportsMultiClipStitch: false,
    durationNote:
      'Local weights run 4s–10s per pass depending on GPU VRAM and quantization; longer videos can be stitched locally.',
    resolutions: ['480p', '720p'],
    requiresApiKey: false,
    requiresPaidApproval: false,
    supportsAsyncPolling: false,
    directUrl: 'https://github.com/Tencent/HunyuanVideo',
    openSource: true,
  },
];

export const VIDEO_MODEL_MAP = Object.fromEntries(
  VIDEO_MODELS.map((m) => [m.id, m]),
) as Record<string, VideoModelSpec>;

export const PRICING_TIER_LABELS: Record<string, string> = {
  completely_free: 'Completely Free (Self-Host)',
  free_credits: 'Free Credits',
  limited_free_tier: 'Limited Free Tier',
  paid_only: 'Paid Only',
};

/**
 * Splits a requested duration into either 1 native clip or N stitchable clips
 * using the model's exact supported capabilities (single source of truth).
 */
export function getClipPlan(
  spec: VideoModelSpec,
  durationSec: number,
): { clips: number; clipDurations: number[]; isStitched: boolean } {
  const safeDuration = spec.durationsSec.includes(durationSec)
    ? durationSec
    : spec.nativeDurationsSec[0] ?? spec.durationsSec[0] ?? 5;

  if (spec.nativeDurationsSec.includes(safeDuration) || !spec.supportsMultiClipStitch) {
    return {
      clips: 1,
      clipDurations: [safeDuration],
      isStitched: false,
    };
  }

  const chunk = spec.stitchClipDurationSec ?? spec.maxNativeDurationSec;
  const clipDurations: number[] = [];
  let remaining = safeDuration;
  while (remaining > 0) {
    const take = Math.min(chunk, remaining);
    clipDurations.push(take);
    remaining -= take;
  }

  return {
    clips: clipDurations.length,
    clipDurations,
    isStitched: clipDurations.length > 1,
  };
}

/**
 * Calculates a transparent estimated USD cost before generation.
 */
export function estimateVideoCost(
  spec: VideoModelSpec,
  durationSec: number,
  resolution: VideoResolution,
): VideoCostCalculation {
  const plan = getClipPlan(spec, durationSec);
  const effectiveDuration = plan.clipDurations.reduce((sum, d) => sum + d, 0);

  if (spec.pricingEstimate.type === 'local_free') {
    return {
      usd: 0,
      clips: plan.clips,
      clipDurations: plan.clipDurations,
      isStitched: plan.isStitched,
      label: '$0.00 (local GPU)',
      breakdown: 'Open-source weights run on your own hardware with no API charge.',
    };
  }

  const fallbackRate = Object.values(spec.pricingEstimate.byResolution)[0];
  const rate = spec.pricingEstimate.byResolution[resolution] ?? fallbackRate;
  if (typeof rate !== 'number') {
    return {
      usd: null,
      clips: plan.clips,
      clipDurations: plan.clipDurations,
      isStitched: plan.isStitched,
      label: spec.pricingEstimate.unitLabel,
      breakdown: spec.pricingEstimate.note,
    };
  }

  if (spec.pricingEstimate.type === 'per_clip') {
    const total = Number((rate * plan.clips).toFixed(2));
    return {
      usd: total,
      clips: plan.clips,
      clipDurations: plan.clipDurations,
      isStitched: plan.isStitched,
      label: `Est. ~$${total.toFixed(2)}`,
      breakdown: plan.isStitched
        ? `${plan.clips} × ${plan.clipDurations[0]}s clips × $${rate.toFixed(2)}/clip`
        : `1 × ${effectiveDuration}s clip × $${rate.toFixed(2)}/clip`,
    };
  }

  const total = Number((rate * effectiveDuration).toFixed(2));
  return {
    usd: total,
    clips: plan.clips,
    clipDurations: plan.clipDurations,
    isStitched: plan.isStitched,
    label: `Est. ~$${total.toFixed(2)}`,
    breakdown: plan.isStitched
      ? `${plan.clips} stitched clips (${effectiveDuration}s total) × $${rate.toFixed(rate < 0.05 ? 4 : 3)}/s at ${resolution}`
      : `${effectiveDuration}s native × $${rate.toFixed(rate < 0.05 ? 4 : 3)}/s at ${resolution}`,
  };
}
