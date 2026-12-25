import { authFetch, optionalAuthHeaders } from './firebase.ts';
import type {
  ChatAttachmentRecord,
  ChatMessageRecord,
  ConversationDetail,
  ConversationSummary,
  OrchestrationMode,
  OrchestrationPlan,
  ProviderStatus,
  ThirdPartyProviderId,
  UsageStatsResponse,
} from '../types/ecosystem.ts';
import type {
  VideoAspectRatio,
  VideoCameraMotion,
  VideoJobRecord,
  VideoMode,
  VideoModelWithStatus,
  VideoPromptEnhanceResult,
  VideoResolution,
} from '../types/video.ts';

async function parseJson<T>(res: Response): Promise<T> {
  const data = (await res.json().catch(() => ({}))) as T & { error?: string };
  if (!res.ok) {
    throw new Error(data.error || `Request failed (${res.status})`);
  }
  return data;
}

export async function fetchProviderStatuses(): Promise<ProviderStatus[]> {
  const headers = await optionalAuthHeaders();
  const res = await fetch('/api/providers/status', { headers });
  const data = await parseJson<{ providers: ProviderStatus[] }>(res);
  return data.providers;
}

export async function fetchCurrentUser(): Promise<{
  id: number;
  uid: string;
  email: string;
  displayName: string | null;
  photoUrl: string | null;
  theme: 'dark' | 'light';
}> {
  const res = await authFetch('/api/me');
  return parseJson(res);
}

export async function saveUserTheme(theme: 'dark' | 'light'): Promise<void> {
  const res = await authFetch('/api/me/theme', {
    method: 'PATCH',
    body: JSON.stringify({ theme }),
  });
  await parseJson(res);
}

export async function saveProviderKey(params: {
  providerId: ThirdPartyProviderId;
  apiKey: string;
  verify?: boolean;
}): Promise<{ providers: ProviderStatus[]; warning?: string }> {
  const res = await authFetch('/api/providers/keys', {
    method: 'POST',
    body: JSON.stringify(params),
  });
  return parseJson(res);
}

export async function setProviderEnabled(
  providerId: ThirdPartyProviderId,
  isEnabled: boolean,
): Promise<ProviderStatus[]> {
  const res = await authFetch(`/api/providers/keys/${encodeURIComponent(providerId)}`, {
    method: 'PATCH',
    body: JSON.stringify({ isEnabled }),
  });
  const data = await parseJson<{ providers: ProviderStatus[] }>(res);
  return data.providers;
}

export async function removeProviderKey(providerId: ThirdPartyProviderId): Promise<ProviderStatus[]> {
  const res = await authFetch(`/api/providers/keys/${encodeURIComponent(providerId)}`, {
    method: 'DELETE',
  });
  const data = await parseJson<{ providers: ProviderStatus[] }>(res);
  return data.providers;
}

export async function fetchConversations(): Promise<ConversationSummary[]> {
  const res = await authFetch('/api/conversations');
  const data = await parseJson<{ conversations: ConversationSummary[] }>(res);
  return data.conversations;
}

export async function fetchConversationDetail(id: string): Promise<ConversationDetail> {
  const res = await authFetch(`/api/conversations/${encodeURIComponent(id)}`);
  const data = await parseJson<{ conversation: ConversationDetail }>(res);
  return data.conversation;
}

export async function deleteConversation(id: string): Promise<void> {
  const res = await authFetch(`/api/conversations/${encodeURIComponent(id)}`, {
    method: 'DELETE',
  });
  await parseJson(res);
}

export async function clearConversationApi(id: string): Promise<void> {
  const res = await authFetch(`/api/conversations/${encodeURIComponent(id)}/clear`, {
    method: 'POST',
  });
  await parseJson(res);
}

export async function truncateConversationApi(
  conversationId: string,
  messageId: string,
  inclusive = true,
): Promise<void> {
  const res = await authFetch(`/api/conversations/${encodeURIComponent(conversationId)}/truncate`, {
    method: 'POST',
    body: JSON.stringify({ messageId, inclusive }),
  });
  await parseJson(res);
}

export async function uploadAttachmentsApi(
  files: File[],
  conversationId?: string | null,
): Promise<{
  attachments: ChatAttachmentRecord[];
  guestTokens: Record<string, string>;
  warnings: string[];
}> {
  const form = new FormData();
  for (const file of files) {
    form.append('files', file);
  }
  if (conversationId) {
    form.append('conversationId', conversationId);
  }
  // Do NOT set Content-Type manually so browser injects multipart boundary
  const headers = await optionalAuthHeaders();
  const res = await fetch('/api/attachments/upload', {
    method: 'POST',
    headers,
    body: form,
  });
  return parseJson(res);
}

export async function deleteAttachmentApi(id: string, guestToken?: string): Promise<void> {
  const headers = await optionalAuthHeaders();
  const query = guestToken ? `?t=${encodeURIComponent(guestToken)}` : '';
  const res = await fetch(`/api/attachments/${encodeURIComponent(id)}${query}`, {
    method: 'DELETE',
    headers,
  });
  await parseJson(res);
}

export interface StreamOrchestrateDone {
  conversationId: string | null;
  persisted: boolean;
  aborted?: boolean;
  userMessage: ChatMessageRecord;
  assistantMessage: ChatMessageRecord;
}

export async function streamOrchestrateApi(
  params: {
    prompt: string;
    mode: OrchestrationMode;
    selectedModelIds?: string[];
    /** One-turn acknowledgement before manually running external limited-free or paid APIs. */
    confirmProviderUsage?: boolean;
    conversationId?: string | null;
    attachmentIds?: string[];
    guestTokens?: Record<string, string>;
    history?: { role: 'user' | 'assistant'; content: string }[];
  },
  callbacks: {
    onStatus?: (message: string) => void;
    onPlan?: (plan: OrchestrationPlan) => void;
    onDelta?: (chunk: string) => void;
    onDone?: (payload: StreamOrchestrateDone) => void;
    onError?: (error: string) => void;
  },
  signal?: AbortSignal,
): Promise<StreamOrchestrateDone | null> {
  const headers = await optionalAuthHeaders({ 'Content-Type': 'application/json' });
  const res = await fetch('/api/orchestrate/stream', {
    method: 'POST',
    headers,
    body: JSON.stringify(params),
    signal,
  });

  if (!res.ok) {
    const errBody = (await res.json().catch(() => ({}))) as { error?: string };
    throw new Error(errBody.error || `Request failed (${res.status})`);
  }
  if (!res.body) {
    throw new Error('Streaming response body is unavailable.');
  }

  const reader = res.body.getReader();
  const decoder = new TextDecoder();
  let buffer = '';
  let finalPayload: StreamOrchestrateDone | null = null;

  while (true) {
    const { done, value } = await reader.read();
    if (done) break;
    buffer += decoder.decode(value, { stream: true });

    let sepIndex = buffer.indexOf('\n\n');
    while (sepIndex !== -1) {
      const rawEvent = buffer.slice(0, sepIndex);
      buffer = buffer.slice(sepIndex + 2);
      sepIndex = buffer.indexOf('\n\n');

      let eventName = 'message';
      let dataStr = '';
      for (const line of rawEvent.split('\n')) {
        if (line.startsWith('event:')) {
          eventName = line.slice(6).trim();
        } else if (line.startsWith('data:')) {
          dataStr += line.slice(5).trim();
        }
      }
      if (!dataStr) continue;

      try {
        const parsed = JSON.parse(dataStr);
        if (eventName === 'status' && typeof parsed.message === 'string') {
          callbacks.onStatus?.(parsed.message);
        } else if (eventName === 'plan' && parsed.plan) {
          callbacks.onPlan?.(parsed.plan as OrchestrationPlan);
        } else if (eventName === 'delta' && typeof parsed.chunk === 'string') {
          callbacks.onDelta?.(parsed.chunk);
        } else if (eventName === 'done') {
          finalPayload = parsed as StreamOrchestrateDone;
          callbacks.onDone?.(finalPayload);
        } else if (eventName === 'error' && typeof parsed.error === 'string') {
          callbacks.onError?.(parsed.error);
          throw new Error(parsed.error);
        }
      } catch (err) {
        if (err instanceof Error && eventName === 'error') throw err;
      }
    }
  }

  return finalPayload;
}

export async function runOrchestrate(params: {
  prompt: string;
  mode: OrchestrationMode;
  selectedModelIds?: string[];
  /** One-turn acknowledgement before manually running external limited-free or paid APIs. */
  confirmProviderUsage?: boolean;
  conversationId?: string | null;
  attachmentIds?: string[];
  guestTokens?: Record<string, string>;
  history?: { role: 'user' | 'assistant'; content: string }[];
}): Promise<{
  conversationId: string | null;
  persisted: boolean;
  userMessage: ChatMessageRecord;
  assistantMessage: ChatMessageRecord;
}> {
  const headers = await optionalAuthHeaders({ 'Content-Type': 'application/json' });
  const res = await fetch('/api/orchestrate', {
    method: 'POST',
    headers,
    body: JSON.stringify(params),
  });
  return parseJson(res);
}

export async function fetchUsageStats(): Promise<UsageStatsResponse> {
  const res = await authFetch('/api/usage');
  return parseJson(res);
}

export async function fetchVideoCatalog(): Promise<VideoModelWithStatus[]> {
  const headers = await optionalAuthHeaders();
  const res = await fetch('/api/video/catalog', { headers });
  const data = await parseJson<{ models: VideoModelWithStatus[] }>(res);
  return data.models;
}

export interface LongVideoPlanApiResult {
  continuityBible: string;
  sceneDurationSec: number;
  totalDurationSec: number;
  scenes: { title: string; prompt: string; transition: string; durationSec: number }[];
}

export async function planLongVideoApi(params: {
  prompt: string;
  sceneCount: number;
  sceneDurationSec: number;
  style: string;
  aspectRatio: VideoAspectRatio;
  plannerModelId: string;
  confirmPlannerUsage: boolean;
}): Promise<LongVideoPlanApiResult> {
  const headers = await optionalAuthHeaders({ 'Content-Type': 'application/json' });
  const res = await fetch('/api/video/long/plan', { method: 'POST', headers, body: JSON.stringify(params) });
  const data = await parseJson<{ plan: LongVideoPlanApiResult }>(res);
  return data.plan;
}

export async function submitLongVideoApi(params: {
  modelId: string;
  prompt: string;
  style: string;
  aspectRatio: VideoAspectRatio;
  resolution: VideoResolution;
  sceneDurationSec: number;
  continuityBible: string;
  scenePrompts: string[];
  confirmPotentialCharges: boolean;
}): Promise<VideoJobRecord> {
  const res = await authFetch('/api/video/jobs', {
    method: 'POST',
    body: JSON.stringify({
      ...params,
      mode: 'text_to_video',
      durationSec: params.sceneDurationSec * params.scenePrompts.length,
    }),
  });
  const data = await parseJson<{ job: VideoJobRecord }>(res);
  return data.job;
}
export async function enhanceVideoPromptApi(params: {
  prompt: string;
  mode: VideoMode;
  style?: string;
}): Promise<VideoPromptEnhanceResult> {
  const headers = await optionalAuthHeaders({ 'Content-Type': 'application/json' });
  const res = await fetch('/api/video/enhance', {
    method: 'POST',
    headers,
    body: JSON.stringify(params),
  });
  return parseJson(res);
}

export async function submitVideoJobApi(params: {
  modelId: string;
  mode: VideoMode;
  prompt: string;
  enhancedPrompt?: string | null;
  style?: string;
  aspectRatio: VideoAspectRatio;
  durationSec: number;
  resolution: VideoResolution;
  referenceImageDataUrl?: string;
  sourceVideoUrl?: string;
  cameraMotion?: VideoCameraMotion | null;
  generateAudio?: boolean;
  /** Per-generation consent for any provider that may consume credits or incur charges. */
  confirmPotentialCharges?: boolean;
}): Promise<VideoJobRecord> {
  const res = await authFetch('/api/video/jobs', {
    method: 'POST',
    body: JSON.stringify(params),
  });
  const data = await parseJson<{ job: VideoJobRecord }>(res);
  return data.job;
}

export async function fetchVideoJobsApi(): Promise<VideoJobRecord[]> {
  const res = await authFetch('/api/video/jobs');
  const data = await parseJson<{ jobs: VideoJobRecord[] }>(res);
  return data.jobs;
}

export async function pollVideoJobApi(id: string): Promise<VideoJobRecord> {
  const res = await authFetch(`/api/video/jobs/${encodeURIComponent(id)}`);
  const data = await parseJson<{ job: VideoJobRecord }>(res);
  return data.job;
}

export async function deleteVideoJobApi(id: string): Promise<void> {
  const res = await authFetch(`/api/video/jobs/${encodeURIComponent(id)}`, {
    method: 'DELETE',
  });
  await parseJson(res);
}

