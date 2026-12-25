import assert from 'node:assert/strict';
import test from 'node:test';
import { buildLongVideoScenePrompt, normalizeLongVideoPlan } from '../server/video/longVideoCore.ts';
import {
  VIDEO_MODEL_MAP,
  estimateVideoCost,
  estimateVideoCostForClipDurations,
} from './videoCatalog.ts';

test('Fal LTX-2.5 Fast T2V exposes only provider-supported durations and sizes', () => {
  const model = VIDEO_MODEL_MAP['fal-ltx-2.5-t2v-fast'];
  assert.ok(model);
  assert.equal(model.apiModelId, 'lightricks/ltx-2.5/text-to-video/fast');
  assert.deepEqual(model.supportedModes, ['text_to_video']);
  assert.deepEqual(model.aspectRatios, ['16:9', '9:16']);
  assert.deepEqual(model.durationsSec, [6, 8, 10, 12, 14, 16, 18, 20]);
  assert.deepEqual(model.resolutions, ['720p', '1080p', '1440p', '2160p']);
  assert.deepEqual(model.durationsByResolution?.['720p'], [6, 8, 10, 12, 14, 16, 18, 20]);
  assert.deepEqual(model.durationsByResolution?.['1080p'], [6, 8, 10, 12, 14, 16, 18, 20]);
  assert.deepEqual(model.durationsByResolution?.['1440p'], [6, 8, 10]);
  assert.deepEqual(model.durationsByResolution?.['2160p'], [6, 8, 10]);
  assert.equal(model.fps, 25);
});

test('Fal LTX-2.5 Fast I2V uses the official image-conditioned endpoint schema', () => {
  const model = VIDEO_MODEL_MAP['fal-ltx-2.5-i2v-fast'];
  assert.ok(model);
  assert.equal(model.apiModelId, 'lightricks/ltx-2.5/image-to-video/fast');
  assert.deepEqual(model.supportedModes, ['image_to_video']);
  assert.deepEqual(model.durationsSec, [6, 8, 10, 12, 14, 16, 18, 20]);
  assert.deepEqual(model.resolutions, ['720p', '1080p', '1440p', '2160p']);
  assert.deepEqual(model.durationsByResolution?.['1440p'], [6, 8, 10]);
  assert.equal(model.pricingTier, 'paid_only');
});

test('Fal LTX-2.5 Fast I2V applies the same resolution-specific duration and price limits', () => {
  const model = VIDEO_MODEL_MAP['fal-ltx-2.5-i2v-fast'];
  assert.ok(model);
  assert.deepEqual(model.durationsByResolution?.['720p'], [6, 8, 10, 12, 14, 16, 18, 20]);
  assert.deepEqual(model.durationsByResolution?.['1080p'], [6, 8, 10, 12, 14, 16, 18, 20]);
  assert.deepEqual(model.durationsByResolution?.['1440p'], [6, 8, 10]);
  assert.deepEqual(model.durationsByResolution?.['2160p'], [6, 8, 10]);

  const costs = [
    estimateVideoCost(model, 10, '720p'),
    estimateVideoCost(model, 10, '1080p'),
    estimateVideoCost(model, 10, '1440p'),
    estimateVideoCost(model, 10, '2160p'),
  ];
  assert.deepEqual(costs.map((cost) => cost.usd), [0.9, 1.3, 1.9, 3.0]);
});

test('Fal LTX-2.5 Fast estimates the documented price per generated second at all resolutions', () => {
  const model = VIDEO_MODEL_MAP['fal-ltx-2.5-t2v-fast'];
  assert.ok(model);
  const costs = [
    estimateVideoCost(model, 10, '720p'),
    estimateVideoCost(model, 10, '1080p'),
    estimateVideoCost(model, 10, '1440p'),
    estimateVideoCost(model, 10, '2160p'),
  ];

  assert.deepEqual(costs.map((cost) => cost.usd), [0.9, 1.3, 1.9, 3.0]);
  assert.ok(costs.every((cost) => !cost.isStitched));
});

test('SiliconFlow MiniMax-H3 exposes the live model and native 5–15 second clip durations', () => {
  const model = VIDEO_MODEL_MAP['siliconflow-minimax-h3-t2v'];
  assert.ok(model);
  assert.equal(model.apiModelId, 'MiniMaxAI/MiniMax-H3');
  assert.deepEqual(model.supportedModes, ['text_to_video']);
  assert.deepEqual(model.nativeDurationsSec, [5, 6, 7, 8, 9, 10, 11, 12, 13, 14, 15]);
  assert.deepEqual(model.resolutions, ['480p', '768p']);
  assert.equal(model.supportsMultiClipStitch, true);
  const cost = estimateVideoCostForClipDurations(model, [5, 10, 15], '768p');
  assert.equal(cost.clips, 3);
  assert.equal(cost.isStitched, true);
  assert.equal(cost.usd, 2.4);
  assert.deepEqual(cost.clipDurations, [5, 10, 15]);
});

test('SiliconFlow MiniMax-H3 image conditioning uses a first-frame mode and is not blind-stitched', () => {
  const model = VIDEO_MODEL_MAP['siliconflow-minimax-h3-i2v'];
  assert.ok(model);
  assert.equal(model.apiModelId, 'MiniMaxAI/MiniMax-H3');
  assert.deepEqual(model.supportedModes, ['image_to_video']);
  assert.equal(model.supportsMultiClipStitch, false);
});

test('long video plan requires the exact requested number of complete scenes', () => {
  const scenes = [
    { title: 'Opening', prompt: 'A detailed opening shot with a subject walking into a wide cinematic environment.', transition: 'The subject approaches the doorway.' },
    { title: 'Discovery', prompt: 'The same subject opens the doorway and discovers a glowing object in the room.', transition: 'The glowing light fills the frame.' },
  ];
  const plan = normalizeLongVideoPlan({ continuityBible: 'Same explorer, dark blue jacket, same observatory and warm practical lighting.', scenes }, 2, 5);
  assert.equal(plan.totalDurationSec, 10);
  assert.equal(plan.scenes.length, 2);
  assert.equal(plan.scenes[0].durationSec, 5);
  assert.throws(() => normalizeLongVideoPlan({ continuityBible: 'Same explorer, dark blue jacket, same observatory and warm practical lighting.', scenes: scenes.slice(0, 1) }, 2, 5), /exactly 2 scenes/);
});

test('long video scene prompts repeat the visual continuity bible and transition', () => {
  const prompt = buildLongVideoScenePrompt(
    'Same explorer, blue jacket, observatory, cool moonlight.',
    { title: 'Discovery', prompt: 'The explorer opens the hatch and finds a glowing object.', transition: 'The glow expands to fill the frame.', durationSec: 5 },
    1,
    3,
  );
  assert.match(prompt, /GLOBAL VISUAL CONTINUITY/);
  assert.match(prompt, /SCENE 2 OF 3/);
  assert.match(prompt, /glow expands/);
  assert.match(prompt, /preserve the exact same subject identity/);
});
