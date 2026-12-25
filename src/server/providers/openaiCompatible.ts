import type { ThirdPartyProviderId } from '../../types/ecosystem.ts';
import {
  estimateTokens,
  type ProviderAdapter,
  type ProviderGenerateInput,
  type ProviderGenerateResult,
} from './types.ts';

interface OpenAiCompatConfig {
  id: ThirdPartyProviderId;
  chatUrl: string;
  verifyUrl: string;
  extraHeaders?: Record<string, string>;
  requestBodyDefaults?: Record<string, unknown>;
  asyncStatusUrlTemplate?: string;
  requestTimeoutMs?: number;
  asyncPollIntervalMs?: number;
  asyncPollMaxAttempts?: number;
  asyncPollHeaders?: Record<string, string>;
  format: 'openai' | 'cohere_v2';
  accountScoped?: boolean;
  verifyModelId?: string;
}

// Strict HTTPS allowlist — prevents SSRF; users never supply custom URLs.
const PROVIDER_ENDPOINTS: Record<ThirdPartyProviderId, OpenAiCompatConfig> = {
  groq: {
    id: 'groq',
    chatUrl: 'https://api.groq.com/openai/v1/chat/completions',
    verifyUrl: 'https://api.groq.com/openai/v1/models',
    format: 'openai',
  },
  openrouter: {
    id: 'openrouter',
    chatUrl: 'https://openrouter.ai/api/v1/chat/completions',
    verifyUrl: 'https://openrouter.ai/api/v1/models',
    extraHeaders: { 'X-Title': 'ALL AI Ecosystem' },
    format: 'openai',
  },
  mistral: {
    id: 'mistral',
    chatUrl: 'https://api.mistral.ai/v1/chat/completions',
    verifyUrl: 'https://api.mistral.ai/v1/models',
    format: 'openai',
  },
  huggingface: {
    id: 'huggingface',
    chatUrl: 'https://router.huggingface.co/v1/chat/completions',
    verifyUrl: 'https://huggingface.co/api/whoami-v2',
    format: 'openai',
  },
  cohere: {
    id: 'cohere',
    chatUrl: 'https://api.cohere.com/v2/chat',
    verifyUrl: 'https://api.cohere.com/v1/models',
    format: 'cohere_v2',
  },
  together: {
    id: 'together',
    chatUrl: 'https://api.together.ai/v1/chat/completions',
    verifyUrl: 'https://api.together.ai/v1/models',
    format: 'openai',
  },
  siliconflow: {
    id: 'siliconflow',
    chatUrl: 'https://api.siliconflow.com/v1/chat/completions',
    verifyUrl: 'https://api.siliconflow.com/v1/models',
    format: 'openai',
  },
  replicate: {
    id: 'replicate',
    chatUrl: 'https://api.replicate.com/v1/predictions',
    verifyUrl: 'https://api.replicate.com/v1/account',
    format: 'openai',
  },
  fal: {
    id: 'fal',
    chatUrl: 'https://queue.fal.run/fal-ai/ltx-video',
    verifyUrl: 'https://api.fal.ai/v1/models',
    format: 'openai',
  },
  sambanova: {
    id: 'sambanova',
    chatUrl: 'https://api.sambanova.ai/v1/chat/completions',
    verifyUrl: 'https://api.sambanova.ai/v1/models',
    format: 'openai',
  },
  cloudflare: {
    id: 'cloudflare',
    chatUrl: 'https://api.cloudflare.com/client/v4/accounts/{accountId}/ai/v1/chat/completions',
    verifyUrl: 'https://api.cloudflare.com/client/v4/accounts/{accountId}/ai/v1/chat/completions',
    accountScoped: true,
    verifyModelId: '@cf/zai-org/glm-4.7-flash',
    format: 'openai',
  },
  nvidia: {
    id: 'nvidia',
    chatUrl: 'https://integrate.api.nvidia.com/v1/chat/completions',
    verifyUrl: 'https://integrate.api.nvidia.com/v1/models',
    // NVIDIA's current Nemotron API reference defaults to SSE; this adapter
    // consumes JSON, so explicitly request a non-streaming response.
    requestBodyDefaults: { stream: false },
    // NIM can return HTTP 202 with NVCF-REQID while inference is pending.
    asyncStatusUrlTemplate: 'https://integrate.api.nvidia.com/v1/status/{requestId}',
    requestTimeoutMs: 90_000,
    asyncPollIntervalMs: 2_000,
    asyncPollMaxAttempts: 12,
    asyncPollHeaders: { 'NVCF-POLL-SECONDS': '5' },
    format: 'openai',
  },
};

export function isThirdPartyProvider(id: string): id is ThirdPartyProviderId {
  return id in PROVIDER_ENDPOINTS;
}

async function waitBeforeRetry(ms: number, signal: AbortSignal): Promise<void> {
  if (signal.aborted) {
    throw signal.reason ?? new Error('Provider request was aborted.');
  }

  await new Promise<void>((resolve, reject) => {
    const timer = setTimeout(() => {
      signal.removeEventListener('abort', onAbort);
      resolve();
    }, ms);

    const onAbort = () => {
      clearTimeout(timer);
      reject(signal.reason ?? new Error('Provider request was aborted.'));
    };

    signal.addEventListener('abort', onAbort, { once: true });
  });
}

export function createThirdPartyAdapter(providerId: ThirdPartyProviderId): ProviderAdapter {
  const cfg = PROVIDER_ENDPOINTS[providerId];

  return {
    id: providerId,

    async verifyKey(apiKey: string): Promise<{ valid: boolean; error?: string }> {
      const trimmed = apiKey.trim();
      if (trimmed.length < 8) {
        return { valid: false, error: 'API key looks too short.' };
      }
      try {
        if (cfg.accountScoped) {
          const parts = trimmed.split(':');
          const accountId = parts.shift() ?? '';
          const token = parts.join(':');
          if (!/^[a-f0-9]{32}$/i.test(accountId) || token.length < 20) {
            return { valid: false, error: 'Cloudflare key must be entered as ACCOUNT_ID:API_TOKEN (32-character account ID followed by the API token).' };
          }
          const check = await fetch(cfg.verifyUrl.replace('{accountId}', accountId), {
            method: 'POST',
            headers: { Authorization: 'Bearer ' + token, Accept: 'application/json', 'Content-Type': 'application/json' },
            body: JSON.stringify({ model: cfg.verifyModelId, messages: [{ role: 'user', content: 'Reply OK.' }], max_tokens: 1, stream: false }),
            redirect: 'error',
            signal: AbortSignal.timeout(15000),
          });
          if (check.ok) return { valid: true };
          return { valid: false, error: 'Cloudflare rejected the Account ID/API token or the Workers AI model is unavailable (HTTP ' + check.status + ').' };
        }
        const authScheme = cfg.id === 'fal' ? 'Key' : 'Bearer';
        const res = await fetch(cfg.verifyUrl, {
          method: 'GET',
          headers: {
            Authorization: `${authScheme} ${trimmed}`,
            Accept: 'application/json',
            ...(cfg.extraHeaders ?? {}),
          },
          // Provider keys are sent in Authorization. Never follow an upstream redirect
          // that could change the request destination or authentication context.
          redirect: 'error',
          signal: AbortSignal.timeout(10000),
        });
        if (res.ok) return { valid: true };
        if (res.status === 401 || res.status === 403) {
          return { valid: false, error: 'Provider rejected this API key (unauthorized).' };
        }
        return { valid: false, error: `Provider verification returned HTTP ${res.status}.` };
      } catch (error) {
        return {
          valid: false,
          error: error instanceof Error ? `Network check failed: ${error.message}` : 'Network check failed.',
        };
      }
    },

    async generate(input: ProviderGenerateInput): Promise<ProviderGenerateResult> {
      const key = input.apiKey?.trim();
      if (!key) {
        throw new Error(`No API key configured for ${providerId}. Add one in User Settings.`);
      }

      let authKey = key;
      let chatUrl = cfg.chatUrl;
      if (cfg.accountScoped) {
        const parts = key.split(':');
        const accountId = parts.shift() ?? '';
        authKey = parts.join(':');
        if (!/^[a-f0-9]{32}$/i.test(accountId) || authKey.length < 20) {
          throw new Error('Cloudflare key must be entered as ACCOUNT_ID:API_TOKEN.');
        }
        chatUrl = cfg.chatUrl.replace('{accountId}', accountId);
      }
      const started = Date.now();
      const messages = [
        ...(input.systemInstruction
          ? [{ role: 'system' as const, content: input.systemInstruction }]
          : []),
        ...(input.history ?? []).slice(-6).map((m) => ({
          role: m.role,
          content: m.content,
        })),
        { role: 'user' as const, content: input.prompt },
      ];

      const timeoutSignal = AbortSignal.timeout(cfg.requestTimeoutMs ?? 30_000);
      const signal = input.signal ? AbortSignal.any([input.signal, timeoutSignal]) : timeoutSignal;
      let res = await fetch(chatUrl, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Authorization: `Bearer ${authKey}`,
          Accept: 'application/json',
          ...(cfg.extraHeaders ?? {}),
        },
        body: JSON.stringify({
          ...(cfg.requestBodyDefaults ?? {}),
          model: input.modelId,
          messages,
        }),
        // All provider destinations are fixed in this module. Do not forward an
        // authenticated model request through an unexpected redirect.
        redirect: 'error',
        signal,
      });

      if (res.status === 202 && cfg.asyncStatusUrlTemplate) {
        // NVIDIA may expose the same UUID through the NVCF-REQID header or
        // a JSON requestId field, depending on the API gateway response.
        let requestId = res.headers.get('NVCF-REQID');
        if (!requestId) {
          try {
            const asyncBody = (await res.json()) as {
              requestId?: string;
              request_id?: string;
            };
            requestId = asyncBody.requestId ?? asyncBody.request_id ?? null;
          } catch {
            requestId = null;
          }
        } else {
          // The ID came from headers; the initial 202 body is not needed.
          // Cancel it to release the fetch connection before polling.
          await res.body?.cancel().catch(() => {});
        }
        if (!requestId || !/^[0-9a-f-]{36}$/i.test(requestId)) {
          throw new Error(`${providerId} accepted the request asynchronously but did not return a valid NVCF request ID.`);
        }

        let completed = false;
        for (let attempt = 0; attempt < (cfg.asyncPollMaxAttempts ?? 0); attempt += 1) {
          await waitBeforeRetry(cfg.asyncPollIntervalMs ?? 2_000, signal);
          const pollUrl = cfg.asyncStatusUrlTemplate.replace(
            '{requestId}',
            encodeURIComponent(requestId),
          );
          res = await fetch(pollUrl, {
            method: 'GET',
            headers: {
              Authorization: `Bearer ${key}`,
              Accept: 'application/json',
              ...(cfg.asyncPollHeaders ?? {}),
            },
            redirect: 'error',
            signal,
          });
          if (res.status !== 202) {
            completed = true;
            break;
          }
        }

        if (!completed && res.status === 202) {
          throw new Error(`${providerId} inference is still pending after the polling window. Retry later; the provider may still be processing the request.`);
        }
      }

      const latencyMs = Date.now() - started;

      if (!res.ok) {
        let detail = `HTTP ${res.status}`;
        try {
          const errJson = (await res.json()) as {
            error?: { message?: string } | string;
            message?: string;
            detail?: string;
            title?: string;
          };
          if (typeof errJson.error === 'string') detail = errJson.error;
          else if (errJson.error?.message) detail = errJson.error.message;
          else if (errJson.detail) detail = errJson.detail;
          else if (errJson.message) detail = errJson.message;
          else if (errJson.title) detail = errJson.title;
        } catch {
          // ignore parse error
        }
        if (res.status === 429) {
          const retryAfter = res.headers.get('retry-after');
          const resetMinute = res.headers.get('x-ratelimit-reset-requests');
          const remainingDaily = res.headers.get('x-ratelimit-remaining-requests-day');
          const resetDaily = res.headers.get('x-ratelimit-reset-requests-day');
          const quotaHints = [
            retryAfter ? `retry after ${retryAfter}` : null,
            resetMinute ? `minute quota resets in ${resetMinute}` : null,
            remainingDaily ? `${remainingDaily} daily requests remaining` : null,
            resetDaily ? `daily quota resets in ${resetDaily}` : null,
          ].filter(Boolean);
          const retryHint = quotaHints.length > 0
            ? ` ${quotaHints.join('; ')}.`
            : ' Check your provider usage dashboard before retrying.';
          const safeDetail = detail.slice(0, 180).replace(/[.?!\\s]+$/, '');
          throw new Error(`${providerId} usage limit reached: ${safeDetail}.${retryHint}`);
        }
        if (res.status === 402) {
          throw new Error(
            `${providerId} requires available credits or an active billing allowance: ${detail.slice(0, 180)}`,
          );
        }
        if (res.status === 401 || res.status === 403) {
          throw new Error(`${providerId} rejected your API key. Please update it in User Settings.`);
        }
        throw new Error(`${providerId} error: ${detail.slice(0, 220)}`);
      }

      const payload = (await res.json()) as {
        choices?: { message?: { content?: string } }[];
        message?: { content?: { text?: string }[] };
      };

      const text =
        cfg.format === 'cohere_v2'
          ? (payload.message?.content ?? []).map((c) => c.text ?? '').join('')
          : (payload.choices?.[0]?.message?.content ?? '');

      if (!text) {
        throw new Error(`${providerId} returned an empty response.`);
      }

      const inputStr = messages.map((m) => m.content).join('\n');
      return {
        text,
        inputTokensEst: estimateTokens(inputStr),
        outputTokensEst: estimateTokens(text),
        latencyMs,
        providerId,
        modelId: input.modelId,
      };
    },
  };
}
