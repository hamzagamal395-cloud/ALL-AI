import type { ProviderId } from '../../types/ecosystem.ts';

export interface ProviderMessage {
  role: 'user' | 'assistant';
  content: string;
}

export interface ProviderMediaPart {
  type: 'image' | 'document' | 'audio' | 'video';
  mimeType: string;
  base64Data: string;
  label?: string;
}

export interface ProviderGenerateInput {
  modelId: string;
  systemInstruction?: string;
  prompt: string;
  history?: ProviderMessage[];
  mediaParts?: ProviderMediaPart[];
  apiKey?: string;
  jsonSchema?: Record<string, unknown>;
  onTextDelta?: (chunk: string) => void;
  signal?: AbortSignal;
}

export interface ProviderGenerateResult {
  text: string;
  inputTokensEst: number;
  outputTokensEst: number;
  latencyMs: number;
  providerId: ProviderId;
  modelId: string;
  aborted?: boolean;
}

export function estimateTokens(text: string): number {
  if (!text) return 0;
  return Math.max(1, Math.ceil(text.length / 4));
}

export interface ProviderAdapter {
  id: ProviderId;
  generate(input: ProviderGenerateInput): Promise<ProviderGenerateResult>;
  verifyKey?(apiKey: string): Promise<{ valid: boolean; error?: string }>;
}
