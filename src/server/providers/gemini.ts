import { GoogleGenAI } from '@google/genai';
import { estimateTokens, type ProviderAdapter, type ProviderGenerateInput, type ProviderGenerateResult } from './types.ts';

let cachedClient: GoogleGenAI | null = null;
let cachedAudioClient: GoogleGenAI | null = null;

export function isGeminiConfigured(): boolean {
  const key = process.env['GEMINI_API_KEY'];
  return Boolean(key && key.trim().length > 0 && key.trim() !== 'MY_GEMINI_API_KEY');
}

export function getGeminiClient(): GoogleGenAI {
  if (!isGeminiConfigured()) {
    throw new Error('The server Gemini API key is not configured. Check Settings > Secrets.');
  }
  if (!cachedClient) {
    cachedClient = new GoogleGenAI({
      apiKey: process.env['GEMINI_API_KEY'],
      httpOptions: { headers: { 'User-Agent': 'aistudio-build' } },
    });
  }
  return cachedClient;
}

// Audio transcription (gemini-3.5-transcribe) requires v1beta endpoint
export function getAudioGeminiClient(): GoogleGenAI {
  if (!isGeminiConfigured()) {
    throw new Error('The server Gemini API key is not configured. Check Settings > Secrets.');
  }
  if (!cachedAudioClient) {
    cachedAudioClient = new GoogleGenAI({
      apiKey: process.env['GEMINI_API_KEY'],
      apiVersion: 'v1beta',
      httpOptions: { headers: { 'User-Agent': 'aistudio-build' } },
    });
  }
  return cachedAudioClient;
}

function formatGeminiError(error: unknown): string {
  const msg = error instanceof Error ? error.message : String(error);
  if (msg.includes('API_KEY_INVALID') || msg.includes('PERMISSION_DENIED') || msg.includes('403')) {
    return 'Gemini API rejected the key. Please verify your key in Settings > Secrets.';
  }
  if (msg.includes('RESOURCE_EXHAUSTED') || msg.includes('429')) {
    return 'Gemini free-tier quota or rate limit was reached. Please wait briefly or upgrade your billing tier.';
  }
  return `Gemini request failed: ${msg.slice(0, 220)}`;
}

const SUPPORTED_MODELS = new Set(['gemini-helium', 'gemini-3.5-flash-lite']);

export const geminiAdapter: ProviderAdapter = {
  id: 'gemini',

  async generate(input: ProviderGenerateInput): Promise<ProviderGenerateResult> {
    const ai = getGeminiClient();
    const model = SUPPORTED_MODELS.has(input.modelId) ? input.modelId : 'gemini-helium';
    const started = Date.now();

    const userContentParts: Array<
      | { type: 'image' | 'document' | 'audio' | 'video'; mime_type: string; data: string }
      | { type: 'text'; text: string }
    > = [];

    if (input.mediaParts && input.mediaParts.length > 0) {
      for (const media of input.mediaParts) {
        if (media.label) {
          userContentParts.push({
            type: 'text',
            text: `[Attached ${media.type}: ${media.label}]`,
          });
        }
        userContentParts.push({
          type: media.type,
          mime_type: media.mimeType,
          data: media.base64Data,
        });
      }
    }
    userContentParts.push({ type: 'text', text: input.prompt });

    const hasHistory = Boolean(input.history && input.history.length > 0);
    const hasMedia = Boolean(input.mediaParts && input.mediaParts.length > 0);

    const requestInput = hasHistory
      ? [
          ...input.history!.slice(-10).map((m) => ({
            type: m.role === 'user' ? ('user_input' as const) : ('model_output' as const),
            content: [{ type: 'text' as const, text: m.content }],
          })),
          {
            type: 'user_input' as const,
            content: userContentParts,
          },
        ]
      : hasMedia
        ? userContentParts
        : input.prompt;

    const inputStr = [
      input.systemInstruction ?? '',
      ...(input.history ?? []).map((h) => h.content),
      input.prompt,
      ...(input.mediaParts ?? []).map((m) => `[${m.type}:${m.label ?? m.mimeType}]`),
    ].join('\n');

    try {
      // Real SSE streaming when caller passes onTextDelta and isn't requesting JSON schema
      if (input.onTextDelta && !input.jsonSchema) {
        const stream = await ai.interactions.create({
          model,
          input: requestInput,
          store: false,
          stream: true,
          ...(input.systemInstruction ? { system_instruction: input.systemInstruction } : {}),
        });

        let accumulated = '';
        let aborted = false;

        for await (const event of stream) {
          if (input.signal?.aborted) {
            aborted = true;
            break;
          }
          if (event.event_type === 'step.delta' && event.delta.type === 'text' && event.delta.text) {
            accumulated += event.delta.text;
            input.onTextDelta(event.delta.text);
          }
        }

        return {
          text: accumulated,
          inputTokensEst: estimateTokens(inputStr),
          outputTokensEst: estimateTokens(accumulated),
          latencyMs: Date.now() - started,
          providerId: 'gemini',
          modelId: model,
          aborted,
        };
      }

      const interaction = await ai.interactions.create({
        model,
        input: requestInput,
        store: false,
        stream: false,
        ...(input.systemInstruction ? { system_instruction: input.systemInstruction } : {}),
        ...(input.jsonSchema
          ? {
              response_format: {
                type: 'text' as const,
                mime_type: 'application/json',
                schema: input.jsonSchema,
              },
            }
          : {}),
      });
      const text = interaction.output_text ?? '';
      return {
        text,
        inputTokensEst: estimateTokens(inputStr),
        outputTokensEst: estimateTokens(text),
        latencyMs: Date.now() - started,
        providerId: 'gemini',
        modelId: model,
      };
    } catch (error) {
      throw new Error(formatGeminiError(error), { cause: error });
    }
  },
};
