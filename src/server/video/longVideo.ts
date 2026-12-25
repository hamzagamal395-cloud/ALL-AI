import { getProviderAdapter } from '../providers/registry.ts';
import type { ProviderId } from '../../types/ecosystem.ts';

export interface LongVideoScene {
  title: string;
  prompt: string;
  transition: string;
  durationSec: number;
}

export interface LongVideoPlan {
  continuityBible: string;
  scenes: LongVideoScene[];
  sceneDurationSec: number;
  totalDurationSec: number;
}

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

function parseJsonObject(text: string): unknown {
  const cleaned = text.trim().replace(/^\u0060{3}(?:json)?\s*/i, '').replace(/\s*\u0060{3}$/i, '');
  return JSON.parse(cleaned);
}

export function normalizeLongVideoPlan(
  raw: unknown,
  sceneCount: number,
  sceneDurationSec: number,
): LongVideoPlan {
  if (!raw || typeof raw !== 'object') {
    throw new Error('The scene planner returned an invalid response. Please try again.');
  }

  const value = raw as {
    continuityBible?: unknown;
    scenes?: unknown;
  };

  if (typeof value.continuityBible !== 'string' || value.continuityBible.trim().length < 20) {
    throw new Error('The scene planner did not provide enough continuity details. Please try again.');
  }
  if (!Array.isArray(value.scenes) || value.scenes.length !== sceneCount) {
    throw new Error(`The scene planner must return exactly ${sceneCount} scenes. Please plan again.`);
  }

  const scenes = value.scenes.map((item, index) => {
    if (!item || typeof item !== 'object') {
      throw new Error(`Scene ${index + 1} is invalid. Please plan again.`);
    }
    const scene = item as { title?: unknown; prompt?: unknown; transition?: unknown };
    if (
      typeof scene.title !== 'string' ||
      typeof scene.prompt !== 'string' ||
      typeof scene.transition !== 'string' ||
      scene.title.trim().length < 2 ||
      scene.prompt.trim().length < 30 ||
      scene.prompt.length > 3500 ||
      scene.transition.trim().length < 5 ||
      scene.transition.length > 600
    ) {
      throw new Error(`Scene ${index + 1} is incomplete or too long. Please plan again.`);
    }
    return {
      title: scene.title.trim().slice(0, 100),
      prompt: scene.prompt.trim(),
      transition: scene.transition.trim(),
      durationSec: sceneDurationSec,
    };
  });

  return {
    continuityBible: value.continuityBible.trim().slice(0, 2400),
    scenes,
    sceneDurationSec,
    totalDurationSec: sceneCount * sceneDurationSec,
  };
}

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
  if (!Number.isInteger(params.sceneCount) || params.sceneCount < 2 || params.sceneCount > 40) {
    throw new Error('Choose between 2 and 40 scenes for one long video.');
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

Return the visual continuity bible and exactly ${params.sceneCount} scenes. Do not add commentary outside the structured response.`,
    jsonSchema: LONG_VIDEO_PLAN_SCHEMA,
  });

  return normalizeLongVideoPlan(parseJsonObject(result.text), params.sceneCount, params.sceneDurationSec);
}

export function buildLongVideoScenePrompt(
  continuityBible: string,
  scene: LongVideoScene,
  index: number,
  total: number,
): string {
  return [
    `GLOBAL VISUAL CONTINUITY — keep every detail consistent across the whole film: ${continuityBible}`,
    `SCENE ${index + 1} OF ${total}: ${scene.title}`,
    scene.prompt,
    `CUT / TRANSITION: ${scene.transition}`,
    'Continuity lock: preserve the exact same subject identity, face, body proportions, wardrobe, props, location geography, colour palette, lighting direction, and visual style. Start from a plausible continuation of the preceding scene; do not reset or introduce a new version of the subject.',
    'Render only the scene itself. No captions, subtitles, watermarks, title cards, UI, or extra scene montage.',
  ].join('\n\n');
}
