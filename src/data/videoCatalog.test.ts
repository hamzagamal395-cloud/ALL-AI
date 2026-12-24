import assert from 'node:assert/strict';
import test from 'node:test';
import {
  VIDEO_MODEL_MAP,
  estimateVideoCost,
} from './videoCatalog.ts';

test('Fal LTX-2.5 Fast T2V exposes only provider-supported durations and sizes', () => {
  const model = VIDEO_MODEL_MAP['fal-ltx-2.5-t2v-fast'];
  assert.ok(model);
  assert.equal(model.apiModelId, 'lightricks/ltx-2.5/text-to-video/fast');
  assert.deepEqual(model.supportedModes, ['text_to_video']);
  assert.deepEqual(model.aspectRatios, ['16:9', '9:16']);
  assert.deepEqual(model.durationsSec, [6, 8, 10, 12, 14, 16, 18, 20]);
  assert.deepEqual(model.resolutions, ['720p', '1080p']);
  assert.equal(model.fps, 25);
});

test('Fal LTX-2.5 Fast I2V uses the official image-conditioned endpoint schema', () => {
  const model = VIDEO_MODEL_MAP['fal-ltx-2.5-i2v-fast'];
  assert.ok(model);
  assert.equal(model.apiModelId, 'lightricks/ltx-2.5/image-to-video/fast');
  assert.deepEqual(model.supportedModes, ['image_to_video']);
  assert.deepEqual(model.durationsSec, [6, 8, 10, 12, 14, 16, 18, 20]);
  assert.equal(model.pricingTier, 'paid_only');
});

test('Fal LTX-2.5 Fast estimates the documented price per generated second', () => {
  const model = VIDEO_MODEL_MAP['fal-ltx-2.5-t2v-fast'];
  assert.ok(model);
  const cost720 = estimateVideoCost(model, 10, '720p');
  const cost1080 = estimateVideoCost(model, 10, '1080p');

  assert.equal(cost720.usd, 0.9);
  assert.equal(cost1080.usd, 1.3);
  assert.equal(cost720.isStitched, false);
  assert.equal(cost1080.isStitched, false);
});
