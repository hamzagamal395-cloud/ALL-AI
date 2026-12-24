import assert from 'node:assert/strict';
import test from 'node:test';
import {
  findModelByApiTarget,
  isPaidOnlyApiTarget,
} from './catalog.ts';

test('resolves a provider API model to the correct catalog pricing entry', () => {
  const mistral = findModelByApiTarget('mistral', 'mistral-small-2603');
  assert.equal(mistral?.id, 'mistral-small-api');
  assert.equal(mistral?.pricing, 'paid_only');

  const together = findModelByApiTarget('together', 'deepseek-ai/DeepSeek-V4.1-Flash-1214');
  assert.equal(together?.id, 'together-llama-free');
  assert.equal(together?.pricing, 'paid_only');
});

test('does not mark dynamic OpenRouter free routing as paid-only', () => {
  assert.equal(isPaidOnlyApiTarget('openrouter', 'openrouter/free'), false);
});

test('requires provider identity and exact API ID for paid-only detection', () => {
  assert.equal(isPaidOnlyApiTarget('mistral', undefined), false);
  assert.equal(isPaidOnlyApiTarget(null, 'mistral-small-2603'), false);
  assert.equal(isPaidOnlyApiTarget('groq', 'mistral-small-2603'), false);
  assert.equal(isPaidOnlyApiTarget('mistral', 'mistral-small-2603'), true);
});

test('legacy website-only catalog entries cannot be identified as runnable API models', () => {
  assert.equal(isPaidOnlyApiTarget('mistral', 'codestral-latest'), false);
  assert.equal(findModelByApiTarget('mistral', 'codestral-latest'), undefined);
});
