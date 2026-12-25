import type { ProviderId } from './ecosystem.ts';

export type VideoMode = 'text_to_video' | 'image_to_video' | 'video_to_video' | 'extend';

/** Camera movement options supported by the fal.ai LTX-2.5 Fast endpoints. */
export type VideoCameraMotion =
  | 'dolly_in'
  | 'dolly_out'
  | 'dolly_left'
  | 'dolly_right'
  | 'jib_up'
  | 'jib_down'
  | 'static'
  | 'focus_shift';

export type VideoPricingTier =
  | 'completely_free'
  | 'free_credits'
  | 'limited_free_tier'
  | 'paid_only';

export type VideoAspectRatio = '16:9' | '9:16' | '1:1';

export type VideoResolution = '480p' | '540p' | '720p' | '768p' | '1080p' | '1440p' | '2160p';

export type VideoJobStatus = 'queued' | 'processing' | 'succeeded' | 'failed' | 'canceled';

export interface VideoPricingEstimate {
  type: 'per_second' | 'per_clip' | 'local_free';
  byResolution: Partial<Record<VideoResolution, number>>;
  unitLabel: string;
  note: string;
}

export interface VideoCostCalculation {
  usd: number | null;
  clips: number;
  clipDurations: number[];
  isStitched: boolean;
  label: string;
  breakdown: string;
}

export interface VideoModelSpec {
  id: string;
  name: string;
  vendor: string;
  providerId: ProviderId | null;
  apiModelId: string | null;
  pricingTier: VideoPricingTier;
  pricingNote: string;
  pricingEstimate: VideoPricingEstimate;
  description: string;
  supportedModes: VideoMode[];
  aspectRatios: VideoAspectRatio[];
  /** Exact durations supported natively by a single provider API call (seconds). */
  nativeDurationsSec: number[];
  /** All selectable durations in the UI (includes multi-clip stitched lengths when supported). */
  durationsSec: number[];
  /** Optional resolution-specific duration constraints for providers with resolution-dependent limits. */
  durationsByResolution?: Partial<Record<VideoResolution, number[]>>;
  maxNativeDurationSec: number;
  fps: number;
  supportsMultiClipStitch: boolean;
  stitchClipDurationSec?: number;
  durationNote: string;
  resolutions: VideoResolution[];
  requiresApiKey: boolean;
  requiresPaidApproval: boolean;
  supportsAsyncPolling: boolean;
  directUrl: string;
  openSource: boolean;
}

export interface VideoModelWithStatus extends VideoModelSpec {
  connected: boolean;
  activatable: boolean;
  statusLabel: string;
}

export interface VideoJobRecord {
  id: string;
  providerId: string;
  modelId: string;
  modelName: string;
  mode: VideoMode;
  prompt: string;
  enhancedPrompt: string | null;
  style: string | null;
  aspectRatio: VideoAspectRatio;
  durationSec: number;
  resolution: VideoResolution;
  status: VideoJobStatus;
  externalJobId: string | null;
  videoUrl: string | null;
  hasLocalFile: boolean;
  errorMessage: string | null;
  clipCount?: number;
  completedClips?: number;
  isStitched?: boolean;
  estimatedCostUsd?: number | null;
  costLabel?: string;
  createdAt: string;
  updatedAt: string;
}

export interface VideoPromptEnhanceResult {
  enhancedPrompt: string;
  rationale: string;
  recommendedModelId: string;
  recommendedStyle: string;
  recommendedAspectRatio: VideoAspectRatio;
  recommendedDurationSec: number;
  recommendedResolution: VideoResolution;
  cameraNotes: string;
}
