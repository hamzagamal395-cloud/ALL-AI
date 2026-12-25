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
    id: 'siliconflow-minimax-h3-t2v',
    name: 'MiniMax-H3 (Text-to-Video)',
    vendor: 'MiniMax via SiliconFlow',
    providerId: 'siliconflow',
    apiModelId: 'MiniMaxAI/MiniMax-H3',
    pricingTier: 'free_credits',
    pricingNote:
      'SiliconFlow lists MiniMax-H3 at $0.08 per generated second. New accounts may receive a small starter credit; all further use is pay-as-you-go.',
    pricingEstimate: {
      type: 'per_second',
      byResolution: { '480p': 0.08, '768p': 0.08 },
      unitLabel: '$0.08 / generated second',
      note: 'SiliconFlow model listing price: $0.08 per second. The provider bills by the requested duration; check the live account price before large jobs.',
    },
    description:
      'Native-audio video generation model supporting text-to-video and first/last-frame conditioning, with clips from 5 to 15 seconds.',
    supportedModes: ['text_to_video'],
    aspectRatios: ['16:9', '9:16', '1:1'],
    nativeDurationsSec: [5, 6, 7, 8, 9, 10, 11, 12, 13, 14, 15],
    durationsSec: [5, 6, 7, 8, 9, 10, 11, 12, 13, 14, 15],
    maxNativeDurationSec: 15,
    fps: 24,
    supportsMultiClipStitch: true,
    durationNote:
      'MiniMax-H3 supports native 5–15 second clips. Long Video Maker generates each scene as a separate native clip and stitches them into one MP4.',
    resolutions: ['480p', '768p'],
    requiresApiKey: true,
    requiresPaidApproval: false,
    supportsAsyncPolling: true,
    directUrl: 'https://www.siliconflow.com/models/minimax-h3',
    openSource: true,
  },
  {
    id: 'siliconflow-minimax-h3-i2v',
    name: 'MiniMax-H3 (First-Frame-to-Video)',
    vendor: 'MiniMax via SiliconFlow',
    providerId: 'siliconflow',
    apiModelId: 'MiniMaxAI/MiniMax-H3',
    pricingTier: 'free_credits',
    pricingNote:
      'SiliconFlow lists MiniMax-H3 at $0.08 per generated second. New accounts may receive a small starter credit; all further use is pay-as-you-go.',
    pricingEstimate: {
      type: 'per_second',
      byResolution: { '480p': 0.08, '768p': 0.08 },
      unitLabel: '$0.08 / generated second',
      note: 'SiliconFlow model listing price: $0.08 per second. The provider bills by the requested duration; check the live account price before large jobs.',
    },
    description:
      'Animate a supplied reference image as the opening frame, with native video and audio generation.',
    supportedModes: ['image_to_video'],
    aspectRatios: ['16:9', '9:16', '1:1'],
    nativeDurationsSec: [5, 6, 7, 8, 9, 10, 11, 12, 13, 14, 15],
    durationsSec: [5, 6, 7, 8, 9, 10, 11, 12, 13, 14, 15],
    maxNativeDurationSec: 15,
    fps: 24,
    supportsMultiClipStitch: false,
    durationNote:
      'MiniMax-H3 supports first-frame-to-video generation natively for 5–15 seconds. Blindly stitching image-conditioned clips is disabled to avoid repeating the same opening frame.',
    resolutions: ['480p', '768p'],
    requiresApiKey: true,
    requiresPaidApproval: false,
    supportsAsyncPolling: true,
    directUrl: 'https://www.siliconflow.com/models/minimax-h3',
    openSource: true,
  },
  {
    id: 'replicate-wan-2.2-fast',
    name: 'Wan 2.2 Fast (Text-to-Video)',
    vendor: 'Alibaba via Replicate',
    providerId: 'replicate',
    apiModelId: 'wan-video/wan-2.2-t2v-fast',
    pricingTier: 'limited_free_tier',
    pricingNote:
      'Replicate may offer limited trial credits. Current base pricing is $0.05 per 480p output or $0.10 per 720p output; stitched videos submit and pay for multiple clips.',
    pricingEstimate: {
      type: 'per_clip',
      byResolution: { '480p': 0.05, '720p': 0.10 },
      unitLabel: '$0.05 / 480p clip · $0.10 / 720p clip',
      note: 'Replicate lists fixed per-output pricing for the base variant. Multi-clip stitched videos incur one output charge per submitted clip; interpolation is disabled.',
    },
    description:
      'Accelerated open-source text-to-video model with asynchronous prediction polling.',
    supportedModes: ['text_to_video'],
    aspectRatios: ['16:9', '9:16'],
    nativeDurationsSec: [5, 6, 7],
    durationsSec: [5, 6, 7, 10, 15],
    maxNativeDurationSec: 7,
    fps: 16,
    supportsMultiClipStitch: true,
    stitchClipDurationSec: 5,
    durationNote:
      'The current Replicate schema accepts 81–121 frames (about 5–7.5s at 16fps). Longer 10s and 15s outputs are assembled from separate 5s jobs.',
    resolutions: ['480p', '720p'],
    requiresApiKey: true,
    requiresPaidApproval: false,
    supportsAsyncPolling: true,
    directUrl: 'https://replicate.com/wan-video/wan-2.2-t2v-fast',
    openSource: true,
  },
  {
    id: 'replicate-wan-2.2-i2v-fast',
    name: 'Wan 2.2 Fast (Image-to-Video)',
    vendor: 'Alibaba via Replicate',
    providerId: 'replicate',
    apiModelId: 'wan-video/wan-2.2-i2v-fast',
    pricingTier: 'limited_free_tier',
    pricingNote:
      'Replicate may offer limited trial credits. Current base pricing is $0.05 per 480p output or $0.11 per 720p output; interpolation is disabled.',
    pricingEstimate: {
      type: 'per_clip',
      byResolution: { '480p': 0.05, '720p': 0.11 },
      unitLabel: '$0.05 / 480p clip · $0.11 / 720p clip',
      note: 'Replicate lists fixed per-output pricing for the base image-to-video variant. Interpolation is disabled, and this model does not stitch clips.',
    },
    description:
      'Image-conditioned Wan 2.2 video generation for animating a still reference frame.',
    supportedModes: ['image_to_video'],
    aspectRatios: ['16:9', '9:16'],
    nativeDurationsSec: [5, 6, 7],
    durationsSec: [5, 6, 7],
    maxNativeDurationSec: 7,
    fps: 16,
    supportsMultiClipStitch: false,
    durationNote:
      'The current Replicate I2V schema requires 81–121 frames (about 5–7.5s at 16fps). Long clips are not blindly stitched so the opening image is not repeated.',
    resolutions: ['480p', '720p'],
    requiresApiKey: true,
    requiresPaidApproval: false,
    supportsAsyncPolling: true,
    directUrl: 'https://replicate.com/wan-video/wan-2.2-i2v-fast',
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
    id: 'fal-ltx-2.5-t2v-fast',
    name: 'LTX-2.5 Fast (Text-to-Video)',
    vendor: 'Lightricks via fal.ai',
    providerId: 'fal',
    apiModelId: 'lightricks/ltx-2.5/text-to-video/fast',
    pricingTier: 'paid_only',
    pricingNote:
      'Pay-as-you-go video generation: $0.09/s at 720p, $0.13/s at 1080p, $0.19/s at 1440p, and $0.30/s at 2160p (4K). Native synchronized audio is included.',
    pricingEstimate: {
      type: 'per_second',
      byResolution: { '720p': 0.09, '1080p': 0.13, '1440p': 0.19, '2160p': 0.30 },
      unitLabel: '$0.09–$0.30/s depending on resolution',
      note: 'Official fal.ai LTX-2.5 Fast output-video rates: $0.09/s at 720p, $0.13/s at 1080p, $0.19/s at 1440p, and $0.30/s at 2160p. A 10-second clip is estimated at $0.90, $1.30, $1.90, or $3.00 respectively, before taxes or account-specific terms.',
    },
    description:
      'Current speed-optimized LTX-2.5 audio-video model with synchronized audio, native multishot prompting and asynchronous queue rendering.',
    supportedModes: ['text_to_video'],
    aspectRatios: ['16:9', '9:16'],
    nativeDurationsSec: [6, 8, 10, 12, 14, 16, 18, 20],
    durationsSec: [6, 8, 10, 12, 14, 16, 18, 20],
    durationsByResolution: {
      '720p': [6, 8, 10, 12, 14, 16, 18, 20],
      '1080p': [6, 8, 10, 12, 14, 16, 18, 20],
      '1440p': [6, 8, 10],
      '2160p': [6, 8, 10],
    },
    maxNativeDurationSec: 20,
    fps: 25,
    supportsMultiClipStitch: false,
    durationNote:
      'LTX-2.5 Fast accepts 6–20 seconds in two-second steps at 720p/1080p. At 1440p and 2160p (4K), the maximum duration is 10 seconds. ALL AI requests 25fps.',
    resolutions: ['720p', '1080p', '1440p', '2160p'],
    requiresApiKey: true,
    requiresPaidApproval: false,
    supportsAsyncPolling: true,
    directUrl: 'https://fal.ai/models/lightricks/ltx-2.5/text-to-video/fast/api',
    openSource: false,
  },
  {
    id: 'fal-ltx-2.5-i2v-fast',
    name: 'LTX-2.5 Fast (Image-to-Video)',
    vendor: 'Lightricks via fal.ai',
    providerId: 'fal',
    apiModelId: 'lightricks/ltx-2.5/image-to-video/fast',
    pricingTier: 'paid_only',
    pricingNote:
      'Pay-as-you-go video generation: $0.09/s at 720p, $0.13/s at 1080p, $0.19/s at 1440p, and $0.30/s at 2160p (4K). Native synchronized audio is included.',
    pricingEstimate: {
      type: 'per_second',
      byResolution: { '720p': 0.09, '1080p': 0.13, '1440p': 0.19, '2160p': 0.30 },
      unitLabel: '$0.09–$0.30/s depending on resolution',
      note: 'Official fal.ai LTX-2.5 Fast output-video rates. A 10-second clip is estimated at $0.90, $1.30, $1.90, or $3.00 at 720p, 1080p, 1440p, and 2160p respectively.',
    },
    description:
      'Animate a reference image with the speed-optimized LTX-2.5 model and generate synchronized native audio.',
    supportedModes: ['image_to_video'],
    aspectRatios: ['16:9', '9:16'],
    nativeDurationsSec: [6, 8, 10, 12, 14, 16, 18, 20],
    durationsSec: [6, 8, 10, 12, 14, 16, 18, 20],
    durationsByResolution: {
      '720p': [6, 8, 10, 12, 14, 16, 18, 20],
      '1080p': [6, 8, 10, 12, 14, 16, 18, 20],
      '1440p': [6, 8, 10],
      '2160p': [6, 8, 10],
    },
    maxNativeDurationSec: 20,
    fps: 25,
    supportsMultiClipStitch: false,
    durationNote:
      'LTX-2.5 Fast accepts 6–20 seconds in two-second steps at 720p/1080p. At 1440p and 2160p (4K), the maximum duration is 10 seconds. ALL AI requests 25fps.',
    resolutions: ['720p', '1080p', '1440p', '2160p'],
    requiresApiKey: true,
    requiresPaidApproval: false,
    supportsAsyncPolling: true,
    directUrl: 'https://fal.ai/models/lightricks/ltx-2.5/image-to-video/fast/api',
    openSource: false,
  },
  {
    id: 'fal-ltx-video',
    name: 'LTX-2.3 22B (Text-to-Video)',
    vendor: 'Lightricks via fal.ai',
    providerId: 'fal',
    apiModelId: 'fal-ai/ltx-2.3-22b/text-to-video',
    pricingTier: 'paid_only',
    pricingNote:
      'Pay-as-you-go billing at $0.001605 per megapixel of generated video. A 121-frame 1280×720 example costs about $0.179.',
    pricingEstimate: {
      type: 'per_second',
      byResolution: { '720p': 0.036 },
      unitLabel: '~$0.036 / sec at 720p (estimate)',
      note: 'Estimated from fal.ai $0.001605/megapixel pricing at 1280×720 and 24fps. Actual charge varies with output size, aspect ratio and frame count.',
    },
    description:
      'Current LTX-2.3 22B hosted text-to-video endpoint with native audio generation and asynchronous queue polling.',
    supportedModes: ['text_to_video'],
    aspectRatios: ['16:9', '9:16', '1:1'],
    nativeDurationsSec: [3, 5, 8, 10, 12, 15, 20],
    durationsSec: [3, 5, 8, 10, 12, 15, 20],
    maxNativeDurationSec: 20,
    fps: 24,
    supportsMultiClipStitch: false,
    durationNote:
      'LTX-2.3 accepts 9–481 frames at a configurable frame rate. ALL AI requests 24fps and supports up to 20 seconds.',
    resolutions: ['720p'],
    requiresApiKey: true,
    requiresPaidApproval: false,
    supportsAsyncPolling: true,
    directUrl: 'https://fal.ai/models/fal-ai/ltx-2.3-22b/text-to-video',
    openSource: false,
  },
  {
    id: 'fal-ltx-2.3-i2v',
    name: 'LTX-2.3 22B (Image-to-Video)',
    vendor: 'Lightricks via fal.ai',
    providerId: 'fal',
    apiModelId: 'fal-ai/ltx-2.3-22b/image-to-video',
    pricingTier: 'paid_only',
    pricingNote:
      'Pay-as-you-go billing at $0.001605 per megapixel of generated video. A 121-frame 1280×720 example costs about $0.179.',
    pricingEstimate: {
      type: 'per_second',
      byResolution: { '720p': 0.036 },
      unitLabel: '~$0.036 / sec at 720p (estimate)',
      note: 'Estimated from fal.ai $0.001605/megapixel pricing at 1280×720 and 24fps. Actual charge varies with output size, aspect ratio and frame count.',
    },
    description:
      'Animate an uploaded still image with LTX-2.3 22B, with generated audio and asynchronous rendering.',
    supportedModes: ['image_to_video'],
    aspectRatios: ['16:9', '9:16', '1:1'],
    nativeDurationsSec: [3, 5, 8, 10, 12, 15, 20],
    durationsSec: [3, 5, 8, 10, 12, 15, 20],
    maxNativeDurationSec: 20,
    fps: 24,
    supportsMultiClipStitch: false,
    durationNote:
      'LTX-2.3 accepts 9–481 frames at a configurable frame rate. ALL AI requests 24fps and supports up to 20 seconds.',
    resolutions: ['720p'],
    requiresApiKey: true,
    requiresPaidApproval: false,
    supportsAsyncPolling: true,
    directUrl: 'https://fal.ai/models/fal-ai/ltx-2.3-22b/image-to-video',
    openSource: false,
  },
  {
    id: 'fal-wan-v2v',
    name: 'LTX-2.3 22B (Video-to-Video)',
    vendor: 'Lightricks via fal.ai',
    providerId: 'fal',
    apiModelId: 'fal-ai/ltx-2.3-22b/video-to-video',
    pricingTier: 'paid_only',
    pricingNote:
      'Pay-as-you-go billing at $0.001605 per megapixel of generated video. A 121-frame 1280×720 example costs about $0.179.',
    pricingEstimate: {
      type: 'per_second',
      byResolution: { '720p': 0.036 },
      unitLabel: '~$0.036 / sec at 720p (estimate)',
      note: 'Estimated from fal.ai $0.001605/megapixel pricing at 1280×720 and 24fps. Actual charge varies with output size, aspect ratio and frame count.',
    },
    description:
      'Transform a source video using text with LTX-2.3 22B, preserving source structure while generating a new result.',
    supportedModes: ['video_to_video'],
    aspectRatios: ['16:9', '9:16', '1:1'],
    nativeDurationsSec: [3, 5, 8, 10, 12, 15, 20],
    durationsSec: [3, 5, 8, 10, 12, 15, 20],
    maxNativeDurationSec: 20,
    fps: 24,
    supportsMultiClipStitch: false,
    durationNote:
      'LTX-2.3 supports 9–481 output frames. ALL AI requests 24fps and lets you select up to 20 seconds; source-video mode does not blindly stitch multiple requests.',
    resolutions: ['720p'],
    requiresApiKey: true,
    requiresPaidApproval: false,
    supportsAsyncPolling: true,
    directUrl: 'https://fal.ai/models/fal-ai/ltx-2.3-22b/video-to-video',
    openSource: false,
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
 * Returns provider-supported durations for the selected output resolution.
 * Most models have one duration set; some endpoints shorten clips at higher resolutions.
 */
export function getSupportedVideoDurations(
  spec: VideoModelSpec,
  resolution: VideoResolution,
): number[] {
  return spec.durationsByResolution?.[resolution] ?? spec.durationsSec;
}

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
export function estimateVideoCostForClipDurations(
  spec: VideoModelSpec,
  clipDurations: number[],
  resolution: VideoResolution,
): VideoCostCalculation {
  const safeDurations = clipDurations.length > 0 ? clipDurations : [spec.nativeDurationsSec[0] ?? 5];
  const effectiveDuration = safeDurations.reduce((sum, duration) => sum + duration, 0);
  const clips = safeDurations.length;
  const isStitched = clips > 1;

  if (spec.pricingEstimate.type === 'local_free') {
    return { usd: 0, clips, clipDurations: safeDurations, isStitched, label: '$0.00 (local GPU)', breakdown: 'Open-source weights run on your own hardware with no API charge.' };
  }

  const fallbackRate = Object.values(spec.pricingEstimate.byResolution)[0];
  const rate = spec.pricingEstimate.byResolution[resolution] ?? fallbackRate;
  if (typeof rate !== 'number') {
    return { usd: null, clips, clipDurations: safeDurations, isStitched, label: spec.pricingEstimate.unitLabel, breakdown: spec.pricingEstimate.note };
  }

  if (spec.pricingEstimate.type === 'per_clip') {
    const total = Number((rate * clips).toFixed(2));
    return { usd: total, clips, clipDurations: safeDurations, isStitched, label: 'Est. ~$' + total.toFixed(2), breakdown: clips > 1 ? clips + ' × generated scene clips × $' + rate.toFixed(2) + '/clip' : '1 × ' + effectiveDuration + 's clip × $' + rate.toFixed(2) + '/clip' };
  }

  const total = Number((rate * effectiveDuration).toFixed(2));
  return { usd: total, clips, clipDurations: safeDurations, isStitched, label: 'Est. ~$' + total.toFixed(2), breakdown: effectiveDuration + ' generated seconds × $' + rate.toFixed(rate < 0.05 ? 4 : 3) + '/s at ' + resolution };
}

export function estimateVideoCost(spec: VideoModelSpec, durationSec: number, resolution: VideoResolution): VideoCostCalculation {
  return estimateVideoCostForClipDurations(spec, getClipPlan(spec, durationSec).clipDurations, resolution);
}