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
  format: 'openai' | 'cohere_v2';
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
  nvidia: {
    id: 'nvidia',
    chatUrl: 'https://integrate.api.nvidia.com/v1/chat/completions',
    verifyUrl: 'https://integrate.api.nvidia.com/v1/models',
    format: 'openai',
  },
};

export function isThirdPartyProvider(id: string): id is ThirdPartyProviderId {
  return id in PROVIDER_ENDPOINTS;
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

      const res = await fetch(cfg.chatUrl, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Authorization: `Bearer ${key}`,
          ...(cfg.extraHeaders ?? {}),
        },
        body: JSON.stringify({
          model: input.modelId,
          messages,
        }),
        // All provider destinations are fixed in this module. Do not forward an
        // authenticated model request through an unexpected redirect.
        redirect: 'error',
        signal: AbortSignal.timeout(30000),
      });

      const latencyMs = Date.now() - started;

      if (!res.ok) {
        let detail = `HTTP ${res.status}`;
        try {
          const errJson = (await res.json()) as { error?: { message?: string } | string; message?: string };
          if (typeof errJson.error === 'string') detail = errJson.error;
          else if (errJson.error?.message) detail = errJson.error.message;
          else if (errJson.message) detail = errJson.message;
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
