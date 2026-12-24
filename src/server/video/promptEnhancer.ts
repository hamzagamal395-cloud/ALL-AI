import { VIDEO_MODELS, VIDEO_STYLES } from '../../data/videoCatalog.ts';
import type { VideoMode, VideoPromptEnhanceResult } from '../../types/video.ts';
import { getProviderAdapter } from '../providers/registry.ts';

const ENHANCE_SCHEMA = {
  type: 'object',
  properties: {
    enhancedPrompt: {
      type: 'string',
      description: 'Rich, film-ready prompt detailing subject, action, camera movement, lighting, lens, and atmosphere.',
    },
    rationale: {
      type: 'string',
      description: 'Brief explanation of how the prompt was improved and why the model/settings fit.',
    },
    recommendedModelId: {
      type: 'string',
      description: 'Best matching video catalog model ID.',
    },
    recommendedStyle: {
      type: 'string',
      enum: [...VIDEO_STYLES],
    },
    recommendedAspectRatio: {
      type: 'string',
      enum: ['16:9', '9:16', '1:1'],
    },
    recommendedDurationSec: {
      type: 'integer',
    },
    recommendedResolution: {
      type: 'string',
      enum: ['480p', '540p', '720p', '1080p'],
    },
    cameraNotes: {
      type: 'string',
      description: 'One concise line on recommended camera motion and pacing.',
    },
  },
  required: [
    'enhancedPrompt',
    'rationale',
    'recommendedModelId',
    'recommendedStyle',
    'recommendedAspectRatio',
    'recommendedDurationSec',
    'recommendedResolution',
    'cameraNotes',
  ],
};

export async function enhanceVideoPrompt(params: {
  prompt: string;
  mode: VideoMode;
  style?: string;
  connectedProviderIds: string[];
}): Promise<VideoPromptEnhanceResult> {
  const gemini = getProviderAdapter('gemini');

  const modelList = VIDEO_MODELS.filter((m) => m.supportedModes.includes(params.mode))
    .map(
      (m) =>
        `- ${m.id}: ${m.name} (provider: ${m.providerId ?? 'local'}, tier: ${m.pricingTier}, native max: ${m.maxNativeDurationSec}s, selectable durations: [${m.durationsSec.join(', ')}]s${m.supportsMultiClipStitch ? ' incl. ffmpeg multi-clip stitch' : ''}, connected: ${
          m.providerId ? params.connectedProviderIds.includes(m.providerId) : false
        })`,
    )
    .join('\n');

  const result = await gemini.generate({
    modelId: 'gemini-helium',
    prompt: `You are the Central AI Brain's Video Director inside ALL AI.
Rewrite the user's idea into a vivid, physically coherent, production-grade AI video generation prompt.
Focus on subject continuity, concrete motion verbs, camera framing, lens, lighting, texture, and pacing. Avoid buzzwords like "8k masterpiece".

Mode: ${params.mode}
Preferred style: ${params.style || 'Cinematic'}
Candidate video models for this mode:
${modelList}

Prefer a model whose provider is connected if available; otherwise prefer a free-credits or limited-free-tier model (never pick a paid-only model requiring approval unless explicitly requested). Pick recommendedDurationSec strictly from the chosen model's selectable durations.

User idea:
${params.prompt}`,
    jsonSchema: ENHANCE_SCHEMA,
  });

  const parsed = JSON.parse(result.text.trim()) as VideoPromptEnhanceResult;
  const fallbackModel =
    VIDEO_MODELS.find((m) => m.supportedModes.includes(params.mode)) ?? VIDEO_MODELS[0];

  const chosenModel =
    VIDEO_MODELS.find((m) => m.id === parsed.recommendedModelId) ?? fallbackModel;

  const requestedDur = Number.isFinite(parsed.recommendedDurationSec)
    ? parsed.recommendedDurationSec
    : chosenModel.nativeDurationsSec[0] ?? 5;
  const closestSupportedDuration = chosenModel.durationsSec.reduce((best, curr) =>
    Math.abs(curr - requestedDur) < Math.abs(best - requestedDur) ? curr : best,
  );

  return {
    enhancedPrompt: parsed.enhancedPrompt || params.prompt,
    rationale: parsed.rationale || 'Expanded camera framing, subject motion, and lighting cues.',
    recommendedModelId: chosenModel.id,
    recommendedStyle: parsed.recommendedStyle || params.style || 'Cinematic',
    recommendedAspectRatio: chosenModel.aspectRatios.includes(parsed.recommendedAspectRatio)
      ? parsed.recommendedAspectRatio
      : chosenModel.aspectRatios[0],
    recommendedDurationSec: closestSupportedDuration,
    recommendedResolution: chosenModel.resolutions.includes(parsed.recommendedResolution)
      ? parsed.recommendedResolution
      : chosenModel.resolutions[0],
    cameraNotes: parsed.cameraNotes || 'Smooth dolly movement with steady natural lighting.',
  };
}
