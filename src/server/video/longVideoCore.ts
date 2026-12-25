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

export function parseLongVideoJson(text: string): unknown {
  const cleaned = text.trim().replace(/^\u0060{3}(?:json)?\s*/i, '').replace(/\s*\u0060{3}$/i, '');
  const firstBrace = cleaned.indexOf('{');
  const lastBrace = cleaned.lastIndexOf('}');
  if (firstBrace < 0 || lastBrace <= firstBrace) {
    throw new Error('The scene planner did not return a JSON scene plan. Try a different AI model.');
  }
  try {
    return JSON.parse(cleaned.slice(firstBrace, lastBrace + 1));
  } catch {
    throw new Error('The scene planner returned invalid JSON. Try again or choose another AI model.');
  }
}

export function normalizeLongVideoPlan(
  raw: unknown,
  sceneCount: number,
  sceneDurationSec: number,
): LongVideoPlan {
  if (!raw || typeof raw !== 'object') {
    throw new Error('The scene planner returned an invalid response. Please try again.');
  }
  const value = raw as { continuityBible?: unknown; scenes?: unknown };
  if (typeof value.continuityBible !== 'string' || value.continuityBible.trim().length < 20) {
    throw new Error('The scene planner did not provide enough continuity details. Please try again.');
  }
  if (!Array.isArray(value.scenes) || value.scenes.length !== sceneCount) {
    throw new Error('The scene planner must return exactly ' + sceneCount + ' scenes. Please plan again.');
  }
  const scenes = value.scenes.map((item, index) => {
    if (!item || typeof item !== 'object') throw new Error('Scene ' + (index + 1) + ' is invalid. Please plan again.');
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
      throw new Error('Scene ' + (index + 1) + ' is incomplete or too long. Please plan again.');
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

export function buildLongVideoScenePrompt(
  continuityBible: string,
  scene: LongVideoScene,
  index: number,
  total: number,
): string {
  return [
    'GLOBAL VISUAL CONTINUITY — keep every detail consistent across the whole film: ' + continuityBible,
    'SCENE ' + (index + 1) + ' OF ' + total + ': ' + scene.title,
    scene.prompt,
    'CUT / TRANSITION: ' + scene.transition,
    'Continuity lock: preserve the exact same subject identity, face, body proportions, wardrobe, props, location geography, colour palette, lighting direction, and visual style. Start from a plausible continuation of the preceding scene; do not reset or introduce a new version of the subject.',
    'Render only the scene itself. No captions, subtitles, watermarks, title cards, UI, or extra scene montage.',
  ].join('\n\n');
}
