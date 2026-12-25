export type CategoryId =
  | 'general'
  | 'coding'
  | 'image'
  | 'video'
  | 'audio'
  | 'writing'
  | 'research'
  | 'math_science'
  | 'translation'
  | 'productivity'
  | 'documents'
  | 'data';

export type PricingTier = 'completely_free' | 'limited_free_tier' | 'paid_only';

export type AccessType = 'api_and_web' | 'web_only' | 'open_weights';

export type AvailabilityStatus = 'operational' | 'beta' | 'waitlist' | 'self_host';

export type ProviderId =
  | 'gemini'
  | 'groq'
  | 'openrouter'
  | 'mistral'
  | 'huggingface'
  | 'cohere'
  | 'together'
  | 'replicate'
  | 'fal'
  | 'siliconflow'
  | 'sambanova'
  | 'nvidia'
  | 'cloudflare';

export type ThirdPartyProviderId = Exclude<ProviderId, 'gemini'>;

export type OrchestrationMode = 'auto' | 'manual' | 'multi' | 'compare';

export type ViewId = 'dashboard' | 'workspace' | 'video' | 'explorer' | 'directory' | 'settings';

export interface AiCategory {
  id: CategoryId;
  name: string;
  shortName: string;
  description: string;
  order: number;
}

export interface AiModelEntry {
  id: string;
  name: string;
  vendor: string;
  monogram: string;
  accentHex: string;
  categoryId: CategoryId;
  secondaryCategories?: CategoryId[];
  description: string;
  capabilities: string[];
  pricing: PricingTier;
  /** Explicitly approved for automatic execution without a per-turn spend prompt. */
  autoRunAllowed?: boolean;
  freeTierLimits: string;
  accessType: AccessType;
  directUrl: string;
  apiProviderId: ProviderId | null;
  apiModelId?: string;
  supportsTextChat: boolean;
  availability: AvailabilityStatus;
  openSource: boolean;
  featured?: boolean;
  popular?: boolean;
}

export interface ProviderMeta {
  id: ProviderId;
  name: string;
  description: string;
  freeTierInfo: string;
  docsUrl: string;
  builtIn: boolean;
  defaultModels: { id: string; label: string; specialty: string }[];
}

export interface ProviderStatus {
  id: ProviderId;
  name: string;
  description: string;
  freeTierInfo: string;
  docsUrl: string;
  builtIn: boolean;
  connected: boolean;
  source: 'server_env' | 'user_key' | 'unconfigured';
  keyHint?: string;
  isEnabled: boolean;
  lastVerifiedAt?: string | null;
  models: { id: string; label: string; specialty: string }[];
}

export interface DelegationStep {
  id: string;
  role: string;
  categoryId: CategoryId;
  task: string;
  recommendedModelName: string;
  recommendedProviderId: ProviderId | null;
  executedProviderId: ProviderId;
  executedModelId: string;
  executedModelName: string;
  rationale: string;
  substituted: boolean;
  substitutionNote?: string;
  status: 'completed' | 'error' | 'unconfigured';
  latencyMs: number;
  inputTokensEst: number;
  outputTokensEst: number;
}

export interface ModelOutputItem {
  stepId: string;
  role: string;
  providerId: ProviderId;
  modelId: string;
  modelName: string;
  content: string;
  status: 'ok' | 'error' | 'unconfigured';
  errorMessage?: string;
  latencyMs: number;
  inputTokensEst: number;
  outputTokensEst: number;
  substituted?: boolean;
  substitutionNote?: string;
}

export interface OrchestrationPlan {
  intent: string;
  complexity: 'direct' | 'multi_step';
  summary: string;
  steps: DelegationStep[];
  videoJobId?: string | null;
  actionLinks?: { label: string; target: 'video' | 'settings' }[];
}

export type ChatAttachmentKind =
  | 'document'
  | 'spreadsheet'
  | 'image'
  | 'code'
  | 'audio'
  | 'video';

export type ChatAttachmentStatus = 'uploading' | 'processing' | 'ready' | 'failed';

export interface ChatAttachmentRecord {
  id: string;
  originalName: string;
  mimeType: string;
  fileKind: ChatAttachmentKind;
  extension: string;
  sizeBytes: number;
  status: ChatAttachmentStatus;
  extractedTextPreview?: string | null;
  extractedCharCount?: number;
  extractionSummary?: string | null;
  processorModel?: string | null;
  errorMessage?: string | null;
  previewUrl?: string | null;
  downloadUrl?: string | null;
  createdAt: string;
}

export interface ChatMessageRecord {
  id: string;
  role: 'user' | 'assistant';
  content: string;
  mode?: OrchestrationMode;
  orchestrationPlan?: OrchestrationPlan | null;
  modelOutputs?: ModelOutputItem[] | null;
  videoJob?: import('./video.ts').VideoJobRecord | null;
  attachments?: ChatAttachmentRecord[];
  createdAt: string;
}

export interface ConversationSummary {
  id: string;
  title: string;
  mode: OrchestrationMode;
  selectedModels: string[];
  attachmentCount?: number;
  createdAt: string;
  updatedAt: string;
}

export interface ConversationDetail extends ConversationSummary {
  messages: ChatMessageRecord[];
  attachments?: ChatAttachmentRecord[];
}

export interface UsageStatsResponse {
  totalRequests: number;
  totalInputTokens: number;
  totalOutputTokens: number;
  avgLatencyMs: number;
  errorCount: number;
  byProvider: { providerId: string; requests: number; tokens: number }[];
  byCategory: { category: string; requests: number }[];
  daily: { date: string; requests: number; tokens: number }[];
  recent: {
    id: number;
    providerId: string;
    modelId: string;
    category: string;
    taskType: string;
    inputTokensEst: number;
    outputTokensEst: number;
    latencyMs: number;
    status: string;
    createdAt: string;
  }[];
}
