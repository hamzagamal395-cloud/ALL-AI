import assert from 'node:assert/strict';
import test from 'node:test';
import {
  MODEL_MAP,
  findModelByApiTarget,
  isAutoRunAllowedApiTarget,
  isPaidOnlyApiTarget,
  requiresProviderUsageConfirmation,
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

test('only explicitly approved API targets can be selected by automatic routing', () => {
  assert.equal(isAutoRunAllowedApiTarget('gemini', 'gemini-helium'), true);
  assert.equal(isAutoRunAllowedApiTarget('gemini', 'gemini-3.5-flash-lite'), true);
  assert.equal(isAutoRunAllowedApiTarget('openrouter', 'openrouter/free'), true);
  assert.equal(isAutoRunAllowedApiTarget('cloudflare', '@cf/zai-org/glm-4.7-flash'), false);
  assert.equal(isAutoRunAllowedApiTarget('groq', 'openai/gpt-oss-120b'), false);
  assert.equal(isAutoRunAllowedApiTarget('mistral', 'mistral-small-2603'), false);
  assert.equal(isAutoRunAllowedApiTarget('together', 'deepseek-ai/DeepSeek-V4.1-Flash-1214'), false);
});

test('limited-free and paid API models require a one-turn acknowledgement', () => {
  const groq = findModelByApiTarget('groq', 'openai/gpt-oss-120b');
  const openrouter = findModelByApiTarget('openrouter', 'openrouter/free');
  const mistral = findModelByApiTarget('mistral', 'mistral-small-2603');
  const gemini = findModelByApiTarget('gemini', 'gemini-helium');

  assert.equal(requiresProviderUsageConfirmation(groq), true);
  assert.equal(requiresProviderUsageConfirmation(openrouter), true);
  assert.equal(requiresProviderUsageConfirmation(mistral), true);
  assert.equal(requiresProviderUsageConfirmation(gemini), true);
  assert.equal(requiresProviderUsageConfirmation(undefined), false);
});

test('NVIDIA Nemotron preview endpoint requires consent and is not auto-routed', () => {
  const model = findModelByApiTarget('nvidia', 'nvidia/nemotron-3.5-lightning-30b-a3b');
  assert.equal(model?.id, 'nvidia-nemotron-3.5-lightning');
  assert.equal(model?.pricing, 'limited_free_tier');
  assert.equal(model?.availability, 'beta');
  assert.equal(requiresProviderUsageConfirmation(model), true);
  assert.equal(isAutoRunAllowedApiTarget('nvidia', 'nvidia/nemotron-3.5-lightning-30b-a3b'), false);
});

test('server-managed Gemini limited-free API models require manual/Compare consent too', () => {
  const gemini = MODEL_MAP['gemini-helium'];
  assert.equal(gemini.apiProviderId, 'gemini');
  assert.equal(gemini.pricing, 'limited_free_tier');
  assert.equal(requiresProviderUsageConfirmation(gemini), true);
});

test('SambaCloud free-tier models are discoverable but require explicit per-turn consent', () => {
  const gptOss = findModelByApiTarget('sambanova', 'gpt-oss-120b');
  const gemma = findModelByApiTarget('sambanova', 'gemma-4-31B-it');

  assert.equal(gptOss?.id, 'sambanova-gpt-oss-120b');
  assert.equal(gptOss?.pricing, 'limited_free_tier');
  assert.equal(gemma?.id, 'sambanova-gemma-4-31b-it');
  assert.equal(gemma?.pricing, 'limited_free_tier');
  assert.equal(requiresProviderUsageConfirmation(gptOss), true);
  assert.equal(requiresProviderUsageConfirmation(gemma), true);
  assert.equal(isAutoRunAllowedApiTarget('sambanova', 'gpt-oss-120b'), false);
  assert.equal(isAutoRunAllowedApiTarget('sambanova', 'gemma-4-31B-it'), false);
});

test('Cloudflare Gemma and Nemotron models are available for manual use', () => {
  const gemma = findModelByApiTarget('cloudflare', '@cf/google/gemma-4-26b-a4b-it');
  const nemotron = findModelByApiTarget('cloudflare', '@cf/nvidia/nemotron-3-120b-a12b');
  assert.equal(gemma?.pricing, 'limited_free_tier');
  assert.equal(nemotron?.pricing, 'limited_free_tier');
  assert.equal(requiresProviderUsageConfirmation(gemma), true);
  assert.equal(requiresProviderUsageConfirmation(nemotron), true);
});
test('Cloudflare GLM is available as a manually selected limited-free text model', () => {
  const model = findModelByApiTarget('cloudflare', '@cf/zai-org/glm-4.7-flash');
  assert.equal(model?.id, 'cloudflare-glm-4.7-flash');
  assert.equal(model?.pricing, 'limited_free_tier');
  assert.equal(model?.supportsTextChat, true);
  assert.equal(requiresProviderUsageConfirmation(model), true);
});
test('legacy website-only catalog entries cannot be identified as runnable API models', () => {
  assert.equal(isPaidOnlyApiTarget('mistral', 'codestral-latest'), false);
  assert.equal(findModelByApiTarget('mistral', 'codestral-latest'), undefined);
});
