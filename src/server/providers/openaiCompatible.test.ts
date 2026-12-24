import assert from 'node:assert/strict';
import test from 'node:test';
import { createThirdPartyAdapter, isThirdPartyProvider } from './openaiCompatible.ts';

async function withMockFetch<T>(
  handler: (url: string, init?: RequestInit) => Promise<Response>,
  run: () => Promise<T>,
): Promise<T> {
  const originalFetch = globalThis.fetch;
  globalThis.fetch = (async (input: RequestInfo | URL, init?: RequestInit) => {
    const url = typeof input === 'string'
      ? input
      : input instanceof URL
        ? input.toString()
        : input.url;
    return handler(url, init);
  }) as typeof fetch;

  try {
    return await run();
  } finally {
    globalThis.fetch = originalFetch;
  }
}

test('provider key verification uses a fixed HTTPS endpoint and rejects redirects', async () => {
  await withMockFetch(async (url, init) => {
    assert.equal(url, 'https://api.groq.com/openai/v1/models');
    assert.equal(init?.method, 'GET');
    assert.equal(init?.redirect, 'error');
    assert.equal(new Headers(init?.headers).get('Authorization'), 'Bearer test-provider-key');
    return new Response('{}', { status: 200 });
  }, async () => {
    const result = await createThirdPartyAdapter('groq').verifyKey!('test-provider-key');
    assert.deepEqual(result, { valid: true });
  });
});

test('provider chat sends credentials only to the fixed endpoint and rejects redirects', async () => {
  await withMockFetch(async (url, init) => {
    assert.equal(url, 'https://api.groq.com/openai/v1/chat/completions');
    assert.equal(init?.method, 'POST');
    assert.equal(init?.redirect, 'error');
    assert.equal(new Headers(init?.headers).get('Authorization'), 'Bearer test-provider-key');

    const body = JSON.parse(String(init?.body)) as {
      model: string;
      messages: { role: string; content: string }[];
    };
    assert.equal(body.model, 'openai/gpt-oss-120b');
    assert.deepEqual(body.messages, [
      { role: 'system', content: 'Be concise.' },
      { role: 'user', content: 'Hello' },
    ]);

    return new Response(JSON.stringify({
      choices: [{ message: { content: 'Hello back.' } }],
    }), { status: 200, headers: { 'content-type': 'application/json' } });
  }, async () => {
    const result = await createThirdPartyAdapter('groq').generate({
      modelId: 'openai/gpt-oss-120b',
      systemInstruction: 'Be concise.',
      prompt: 'Hello',
      apiKey: 'test-provider-key',
    });
    assert.equal(result.text, 'Hello back.');
    assert.equal(result.providerId, 'groq');
  });
});

test('Cohere v2 responses are parsed without changing the redirect policy', async () => {
  await withMockFetch(async (url, init) => {
    assert.equal(url, 'https://api.cohere.com/v2/chat');
    assert.equal(init?.redirect, 'error');
    return new Response(JSON.stringify({
      message: { content: [{ type: 'text', text: 'Cohere response.' }] },
    }), { status: 200, headers: { 'content-type': 'application/json' } });
  }, async () => {
    const result = await createThirdPartyAdapter('cohere').generate({
      modelId: 'command-a-03-2025',
      prompt: 'Explain the result.',
      apiKey: 'test-provider-key',
    });
    assert.equal(result.text, 'Cohere response.');
  });
});

test('provider 429 errors include the provider retry-after hint without assuming a free plan', async () => {
  await withMockFetch(async (url, init) => {
    assert.equal(url, 'https://api.groq.com/openai/v1/chat/completions');
    assert.equal(init?.redirect, 'error');
    return new Response(JSON.stringify({
      error: { message: 'Requests per minute limit exceeded.' },
    }), {
      status: 429,
      headers: { 'retry-after': '12' },
    });
  }, async () => {
    await assert.rejects(
      createThirdPartyAdapter('groq').generate({
        modelId: 'openai/gpt-oss-120b',
        prompt: 'Hello',
        apiKey: 'test-provider-key',
      }),
      /usage limit reached: Requests per minute limit exceeded.*Retry after: 12/,
    );
  });
});

test('SambaCloud 429 errors expose documented daily quota headers', async () => {
  await withMockFetch(async () => new Response(JSON.stringify({
    error: { message: 'Daily request limit reached.' },
  }), {
    status: 429,
    headers: {
      'x-ratelimit-limit-requests': '20',
      'x-ratelimit-remaining-requests': '0',
      'x-ratelimit-reset-requests': '42s',
      'x-ratelimit-limit-requests-day': '20',
      'x-ratelimit-remaining-requests-day': '0',
      'x-ratelimit-reset-requests-day': '3h',
    },
  }), async () => {
    await assert.rejects(
      createThirdPartyAdapter('sambanova').generate({
        modelId: 'gpt-oss-120b',
        prompt: 'Hello',
        apiKey: 'test-sambanova-key',
      }),
      /daily quota resets in 3h.*0 daily requests remaining/,
    );
  });
});

test('provider 402 errors identify credit or billing requirements', async () => {
  await withMockFetch(async () => new Response(JSON.stringify({
    error: { message: 'Insufficient credits.' },
  }), { status: 402 }), async () => {
    await assert.rejects(
      createThirdPartyAdapter('groq').generate({
        modelId: 'openai/gpt-oss-120b',
        prompt: 'Hello',
        apiKey: 'test-provider-key',
      }),
      /requires available credits or an active billing allowance/,
    );
  });
});

test('SambaCloud is registered as a first-party supported third-party provider ID', () => {
  assert.equal(isThirdPartyProvider('sambanova'), true);
  assert.equal(isThirdPartyProvider('unknown-provider'), false);
});

test('SambaCloud uses the documented models endpoint for key verification', async () => {
  await withMockFetch(async (url, init) => {
    assert.equal(url, 'https://api.sambanova.ai/v1/models');
    assert.equal(init?.method, 'GET');
    assert.equal(init?.redirect, 'error');
    assert.equal(new Headers(init?.headers).get('Authorization'), 'Bearer test-sambanova-key');
    return new Response('{}', { status: 200 });
  }, async () => {
    const result = await createThirdPartyAdapter('sambanova').verifyKey!('test-sambanova-key');
    assert.deepEqual(result, { valid: true });
  });
});

test('SambaCloud uses the current case-sensitive model ID on its OpenAI-compatible chat endpoint', async () => {
  await withMockFetch(async (url, init) => {
    assert.equal(url, 'https://api.sambanova.ai/v1/chat/completions');
    assert.equal(init?.method, 'POST');
    assert.equal(init?.redirect, 'error');
    assert.equal(new Headers(init?.headers).get('Authorization'), 'Bearer test-sambanova-key');
    const body = JSON.parse(String(init?.body)) as { model: string };
    assert.equal(body.model, 'gemma-4-31B-it');
    return new Response(JSON.stringify({
      choices: [{ message: { content: 'SambaCloud response.' } }],
    }), { status: 200, headers: { 'content-type': 'application/json' } });
  }, async () => {
    const result = await createThirdPartyAdapter('sambanova').generate({
      modelId: 'gemma-4-31B-it',
      prompt: 'Explain the result.',
      apiKey: 'test-sambanova-key',
    });
    assert.equal(result.text, 'SambaCloud response.');
    assert.equal(result.providerId, 'sambanova');
  });
});

test('short provider API keys are rejected before network access', async () => {
  let fetchCalled = false;
  await withMockFetch(async () => {
    fetchCalled = true;
    return new Response('{}', { status: 200 });
  }, async () => {
    const result = await createThirdPartyAdapter('groq').verifyKey!('short');
    assert.equal(result.valid, false);
  });
  assert.equal(fetchCalled, false);
});
