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
      /usage limit reached: Requests per minute limit exceeded.*retry after 12/,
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
      /0 daily requests remaining.*daily quota resets in 3h/,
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

test('NVIDIA NIM uses the documented OpenAI-compatible model endpoint for verification and inference', async () => {
  await withMockFetch(async (url, init) => {
    assert.equal(url, 'https://integrate.api.nvidia.com/v1/models');
    assert.equal(init?.method, 'GET');
    assert.equal(init?.redirect, 'error');
    assert.equal(new Headers(init?.headers).get('Authorization'), 'Bearer test-nvidia-key');
    return new Response('{}', { status: 200 });
  }, async () => {
    const verified = await createThirdPartyAdapter('nvidia').verifyKey!('test-nvidia-key');
    assert.deepEqual(verified, { valid: true });
  });

  await withMockFetch(async (url, init) => {
    assert.equal(url, 'https://integrate.api.nvidia.com/v1/chat/completions');
    assert.equal(init?.method, 'POST');
    assert.equal(init?.redirect, 'error');
    assert.equal(new Headers(init?.headers).get('Authorization'), 'Bearer test-nvidia-key');
    const body = JSON.parse(String(init?.body)) as { model: string };
    assert.equal(body.model, 'nvidia/nemotron-3.5-lightning-30b-a3b');
    assert.equal((JSON.parse(String(init?.body)) as { stream: boolean }).stream, false);
    return new Response(JSON.stringify({
      choices: [{ message: { content: 'Nemotron response.' } }],
    }), { status: 200, headers: { 'content-type': 'application/json' } });
  }, async () => {
    const result = await createThirdPartyAdapter('nvidia').generate({
      modelId: 'nvidia/nemotron-3.5-lightning-30b-a3b',
      prompt: 'Explain this.',
      apiKey: 'test-nvidia-key',
    });
    assert.equal(result.text, 'Nemotron response.');
    assert.equal(result.providerId, 'nvidia');
  });
});

test('NVIDIA NIM JSON mode waits for a 202 request using NVCF-REQID', async () => {
  let pollCount = 0;
  await withMockFetch(async (url, init) => {
    assert.equal(init?.redirect, 'error');
    assert.equal(new Headers(init?.headers).get('Authorization'), 'Bearer test-nvidia-key');

    if (url === 'https://integrate.api.nvidia.com/v1/chat/completions') {
      const body = JSON.parse(String(init?.body)) as { stream: boolean };
      assert.equal(body.stream, false);
      return new Response('{}', {
        status: 202,
        headers: { 'NVCF-REQID': '12345678-1234-4234-8234-123456789abc' },
      });
    }

    assert.equal(
      url,
      'https://integrate.api.nvidia.com/v1/status/12345678-1234-4234-8234-123456789abc',
    );
    assert.equal(init?.method, 'GET');
    assert.equal(new Headers(init?.headers).get('NVCF-POLL-SECONDS'), '5');
    pollCount += 1;
    return new Response(JSON.stringify({
      choices: [{ message: { content: 'Completed after polling.' } }],
    }), { status: 200, headers: { 'content-type': 'application/json' } });
  }, async () => {
    const result = await createThirdPartyAdapter('nvidia').generate({
      modelId: 'nvidia/nemotron-3.5-lightning-30b-a3b',
      prompt: 'Wait for completion.',
      apiKey: 'test-nvidia-key',
    });
    assert.equal(result.text, 'Completed after polling.');
    assert.equal(pollCount, 1);
  });
});

test('NVIDIA NIM can poll a 202 response using a JSON requestId body', async () => {
  let pollCount = 0;
  await withMockFetch(async (url, init) => {
    if (url === 'https://integrate.api.nvidia.com/v1/chat/completions') {
      assert.equal(init?.method, 'POST');
      return new Response(JSON.stringify({
        requestId: '12345678-1234-4234-8234-123456789abc',
      }), { status: 202, headers: { 'content-type': 'application/json' } });
    }
    assert.equal(
      url,
      'https://integrate.api.nvidia.com/v1/status/12345678-1234-4234-8234-123456789abc',
    );
    pollCount += 1;
    return new Response(JSON.stringify({
      choices: [{ message: { content: 'Body request ID completed.' } }],
    }), { status: 200, headers: { 'content-type': 'application/json' } });
  }, async () => {
    const result = await createThirdPartyAdapter('nvidia').generate({
      modelId: 'nvidia/nemotron-3.5-lightning-30b-a3b',
      prompt: 'Use the JSON request ID.',
      apiKey: 'test-nvidia-key',
    });
    assert.equal(result.text, 'Body request ID completed.');
    assert.equal(pollCount, 1);
  });
});

test('NVIDIA NIM rejects asynchronous responses without a valid NVCF request ID', async () => {
  await withMockFetch(async () => new Response('{}', { status: 202 }), async () => {
    await assert.rejects(
      createThirdPartyAdapter('nvidia').generate({
        modelId: 'nvidia/nemotron-3.5-lightning-30b-a3b',
        prompt: 'Test request ID validation.',
        apiKey: 'test-nvidia-key',
      }),
      /did not return a valid NVCF request ID/,
    );
  });
});

test('SambaCloud is registered as a first-party supported third-party provider ID', () => {
  assert.equal(isThirdPartyProvider('sambanova'), true);
  assert.equal(isThirdPartyProvider('unknown-provider'), false);
  assert.equal(isThirdPartyProvider('nvidia'), true);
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

test('Cloudflare Workers AI validates the Account ID and token format before network access', async () => {
  let fetchCalled = false;
  await withMockFetch(async () => { fetchCalled = true; return new Response('{}', { status: 200 }); }, async () => {
    const result = await createThirdPartyAdapter('cloudflare').verifyKey!('bad-account:short-token');
    assert.equal(result.valid, false);
    assert.match(result.error || '', /ACCOUNT_ID:API_TOKEN/);
  });
  assert.equal(fetchCalled, false);
});

test('Cloudflare Workers AI verifies account-scoped credentials using its free GLM model', async () => {
  const accountId = '0123456789abcdef0123456789abcdef';
  await withMockFetch(async (url, init) => {
    assert.equal(url, 'https://api.cloudflare.com/client/v4/accounts/' + accountId + '/ai/v1/chat/completions');
    assert.equal(init?.method, 'POST');
    assert.equal(init?.redirect, 'error');
    assert.equal(new Headers(init?.headers).get('Authorization'), 'Bearer test-cloudflare-token-123456789');
    const body = JSON.parse(String(init?.body)) as { model: string; max_tokens: number };
    assert.equal(body.model, '@cf/zai-org/glm-4.7-flash');
    assert.equal(body.max_tokens, 1);
    return new Response(JSON.stringify({ choices: [{ message: { content: 'OK' } }] }), { status: 200 });
  }, async () => {
    const result = await createThirdPartyAdapter('cloudflare').verifyKey!(accountId + ':test-cloudflare-token-123456789');
    assert.deepEqual(result, { valid: true });
  });
});

test('Cloudflare Workers AI sends chat only to the validated account endpoint', async () => {
  const accountId = '0123456789abcdef0123456789abcdef';
  await withMockFetch(async (url, init) => {
    assert.equal(url, 'https://api.cloudflare.com/client/v4/accounts/' + accountId + '/ai/v1/chat/completions');
    assert.equal(init?.redirect, 'error');
    assert.equal(new Headers(init?.headers).get('Authorization'), 'Bearer test-cloudflare-token-123456789');
    const body = JSON.parse(String(init?.body)) as { model: string };
    assert.equal(body.model, '@cf/zai-org/glm-4.7-flash');
    return new Response(JSON.stringify({ choices: [{ message: { content: 'Cloudflare response.' } }] }), { status: 200 });
  }, async () => {
    const result = await createThirdPartyAdapter('cloudflare').generate({
      modelId: '@cf/zai-org/glm-4.7-flash',
      prompt: 'Explain free-tier model routing.',
      apiKey: accountId + ':test-cloudflare-token-123456789',
    });
    assert.equal(result.text, 'Cloudflare response.');
    assert.equal(result.providerId, 'cloudflare');
  });
});

test('Cloudflare is a registered supported provider', () => {
  assert.equal(isThirdPartyProvider('cloudflare'), true);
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
