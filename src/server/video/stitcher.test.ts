import assert from 'node:assert/strict';
import test from 'node:test';
import { areAllStitchClipsTerminal } from './stitcher.ts';

test('a failed scene does not finalize a stitch while other scenes are still running', () => {
  assert.equal(areAllStitchClipsTerminal([
    { status: 'failed' },
    { status: 'processing' },
    { status: 'queued' },
  ]), false);
});

test('a stitch is terminal once every scene has succeeded, failed, or been canceled', () => {
  assert.equal(areAllStitchClipsTerminal([
    { status: 'succeeded' },
    { status: 'failed' },
    { status: 'canceled' },
  ]), true);
});

test('an empty scene list is not considered a completed stitch', () => {
  assert.equal(areAllStitchClipsTerminal([]), false);
});
