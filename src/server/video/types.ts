import type {
  VideoAspectRatio,
  VideoCameraMotion,
  VideoJobStatus,
  VideoMode,
  VideoResolution,
} from '../../types/video.ts';

export interface VideoSubmitInput {
  apiKey: string;
  apiModelId: string;
  mode: VideoMode;
  prompt: string;
  aspectRatio: VideoAspectRatio;
  durationSec: number;
  resolution: VideoResolution;
  referenceImageDataUrl?: string;
  sourceVideoUrl?: string;
  cameraMotion?: VideoCameraMotion | null;
  generateAudio?: boolean;
}

export interface VideoSubmitOutput {
  status: VideoJobStatus;
  externalJobId: string | null;
  pollUrl?: string | null;
  outputVideoUrl?: string | null;
  videoBuffer?: Buffer;
  contentType?: string;
  errorMessage?: string | null;
}

export interface VideoPollOutput {
  status: VideoJobStatus;
  outputVideoUrl?: string | null;
  errorMessage?: string | null;
}

export interface VideoProviderAdapter {
  id: 'siliconflow' | 'replicate' | 'fal' | 'huggingface';
  submit(input: VideoSubmitInput): Promise<VideoSubmitOutput>;
  poll?(apiKey: string, externalJobId: string, pollUrl?: string | null): Promise<VideoPollOutput>;
}
