import { getProviderAdapter } from '../providers/registry.ts';
import type { ProviderId } from '../../types/ecosystem.ts';
import { normalizeLongVideoPlan, parseLongVideoJson } from './longVideoCore.ts';
import type { LongVideoPlan } from './longVideoCore.ts';
export { buildLongVideoScenePrompt, normalizeLongVideoPlan, parseLongVideoJson } from './longVideoCore.ts';
export type { LongVideoPlan, LongVideoScene } from './longVideoCore.ts';

const LONG_VIDEO_PLAN_SCHEMA = {
  type: 'object',
  properties: {
    continuityBible: {
      type: 'string',
      description: 'A compact visual bible locking character identity, wardrobe, environment, palette, lighting, props, and camera language across every scene.',
    },
    scenes: {
      type: 'array',
      items: {
        type: 'object',
        properties: {
          title: { type: 'string' },
          prompt: {
            type: 'string',
            description: 'A self-contained, detailed video-generation prompt for this scene. Describe visible action, framing, camera movement, lighting, and the exact state at the end of the scene.',
          },
          transition: {
            type: 'string',
            description: 'Describe how the last frame of this scene leads naturally into the next scene. For the final scene, describe a deliberate closing shot.',
          },
        },
        required: ['title', 'prompt', 'transition'],
      },
    },
  },
  required: ['continuityBible', 'scenes'],
};

export async function planLongVideoScenes(params: {
  prompt: string;
  sceneCount: number;
  sceneDurationSec: number;
  style: string;
  aspectRatio: string;
  plannerProviderId: ProviderId;
  plannerModelId: string;
  apiKey?: string;
}): Promise<LongVideoPlan> {
  if (!Number.isInteger(params.sceneCount) || params.sceneCount < 2 || params.sceneCount > 20) {
    throw new Error('Choose between 2 and 20 scenes for one long video.');
  }
  if (!Number.isInteger(params.sceneDurationSec) || params.sceneDurationSec < 3 || params.sceneDurationSec > 20) {
    throw new Error('The selected model has an unsupported scene duration.');
  }

  const planner = getProviderAdapter(params.plannerProviderId);
  const result = await planner.generate({
    modelId: params.plannerModelId,
    apiKey: params.apiKey,
    prompt: `You are a professional film director and continuity supervisor inside ALL AI.
Create a complete, coherent long-form video as exactly ${params.sceneCount} consecutive scenes.
Every scene will be rendered as a separate ${params.sceneDurationSec}-second AI video clip and then concatenated in order. The clips must feel like one continuous film, not unrelated shots.

USER'S VIDEO IDEA:
${params.prompt}

PRODUCTION SETTINGS:
- Visual style: ${params.style}
- Aspect ratio: ${params.aspectRatio}
- Exactly ${params.sceneCount} scenes, each exactly ${params.sceneDurationSec} seconds.
- One consistent main subject, same face/body/clothing/age/colours, same world, props and lighting logic throughout.
- Each scene prompt must stand alone because the video model will not see previous clips.
- Repeat essential identity and environment details inside each scene prompt. Never rely on "same as before" alone.
- Give each scene one clear physical action with a beginning, development, and end frame.
- The end frame and transition of scene N must set up the opening action of scene N+1.
- Vary shot size and camera movement purposefully; avoid repeating the same shot.
- No abrupt teleporting, unexplained outfit changes, duplicated people, random text, subtitles, logos, or scene resets.
- Build a beginning, escalating middle, and satisfying ending. The final scene must resolve the story.
- Keep prompts concrete and filmable; avoid abstract emotion without visible action.

Return ONLY one valid JSON object with exactly these keys:
{"continuityBible":"...","scenes":[{"title":"...","prompt":"...","transition":"..."}]}
The scenes array must contain exactly ${params.sceneCount} items. Do not wrap the JSON in Markdown or add commentary.`,
    jsonSchema: LONG_VIDEO_PLAN_SCHEMA,
  });

  return normalizeLongVideoPlan(parseLongVideoJson(result.text), params.sceneCount, params.sceneDurationSec);
}
