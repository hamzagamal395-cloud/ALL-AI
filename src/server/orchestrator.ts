import {
  AI_MODELS,
  MODEL_MAP,
  findModelByApiTarget,
  isAutoRunAllowedApiTarget,
  requiresProviderUsageConfirmation,
} from '../data/catalog.ts';
import type {
  CategoryId,
  ChatAttachmentKind,
  DelegationStep,
  ModelOutputItem,
  OrchestrationMode,
  OrchestrationPlan,
  ProviderId,
  ThirdPartyProviderId,
} from '../types/ecosystem.ts';
import type { VideoJobRecord } from '../types/video.ts';
import { extractBinaryAttachmentWithGemini } from './attachments/processor.ts';
import { readUploadBuffer } from './attachments/storage.ts';
import { isGeminiConfigured } from './providers/gemini.ts';
import { getProviderAdapter, resolveProvidersForUser } from './providers/registry.ts';
import type { ProviderMediaPart, ProviderMessage } from './providers/types.ts';
import { detectVideoIntent, runVideoToolFromChat } from './video/tool.ts';

interface PlannerRawPlan {
  intent: string;
  complexity: 'direct' | 'multi_step';
  summary: string;
  subtasks: {
    role: string;
    categoryId: CategoryId;
    recommendedCatalogId: string;
    task: string;
    rationale: string;
  }[];
}

const VALID_CATEGORIES: CategoryId[] = [
  'general',
  'coding',
  'image',
  'video',
  'audio',
  'writing',
  'research',
  'math_science',
  'translation',
  'productivity',
  'documents',
  'data',
];

const PLANNER_SCHEMA = {
  type: 'object',
  properties: {
    intent: { type: 'string', description: 'Short 3-6 word summary of the user intent.' },
    complexity: { type: 'string', enum: ['direct', 'multi_step'] },
    summary: { type: 'string', description: 'One concise sentence explaining the delegation plan.' },
    subtasks: {
      type: 'array',
      items: {
        type: 'object',
        properties: {
          role: { type: 'string', description: 'Specialist role title, e.g. Document Analyst, Code Debugger, Researcher.' },
          categoryId: { type: 'string', enum: VALID_CATEGORIES },
          recommendedCatalogId: { type: 'string', description: 'Catalog model ID best suited for this subtask.' },
          task: { type: 'string', description: 'Focused instruction for this specialist model.' },
          rationale: { type: 'string', description: 'One crisp sentence explaining why this model fits the subtask.' },
        },
        required: ['role', 'categoryId', 'recommendedCatalogId', 'task', 'rationale'],
      },
    },
  },
  required: ['intent', 'complexity', 'summary', 'subtasks'],
};

interface OrchestrationPlannerTarget {
  providerId: ProviderId;
  modelId: string;
  modelName: string;
  apiKey?: string;
}

function selectOrchestrationPlannerTarget(
  connectedProviderIds: string[],
  decryptedKeys: Map<ThirdPartyProviderId, string>,
  geminiReady: boolean,
  confirmProviderUsage: boolean,
): OrchestrationPlannerTarget | null {
  const priority = (providerId: ProviderId) =>
    providerId === 'openrouter' ? 0 : providerId === 'cloudflare' ? 1 : providerId === 'groq' ? 2 : providerId === 'sambanova' ? 3 : providerId === 'gemini' ? 4 : 5;
  const candidates = AI_MODELS.filter((model) => {
    if (!model.supportsTextChat || !model.apiProviderId || !model.apiModelId || (model.availability !== 'operational' && !(confirmProviderUsage && model.availability === 'beta'))) return false;
    if (!connectedProviderIds.includes(model.apiProviderId)) return false;
    if (model.pricing === 'paid_only') return false;
    return model.autoRunAllowed === true || (confirmProviderUsage && model.pricing !== 'completely_free');
  }).sort((a, b) => priority(a.apiProviderId!) - priority(b.apiProviderId!));
  for (const model of candidates) {
    const providerId = model.apiProviderId!;
    if (providerId === 'gemini' && geminiReady) {
      return { providerId, modelId: model.apiModelId!, modelName: model.name };
    }
    if (providerId !== 'gemini' && decryptedKeys.has(providerId)) {
      return { providerId, modelId: model.apiModelId!, modelName: model.name, apiKey: decryptedKeys.get(providerId) };
    }
  }
  return null;
}

function buildTextCatalogSummary(connectedProviderIds: string[], confirmProviderUsage: boolean, plannerProviderId: ProviderId): string {
  return AI_MODELS.filter((model) =>
    model.supportsTextChat && model.apiProviderId && model.apiModelId &&
    (model.availability === 'operational' || (confirmProviderUsage && model.availability === 'beta')) && connectedProviderIds.includes(model.apiProviderId) &&
    model.pricing !== 'paid_only' &&
    (model.autoRunAllowed === true || (confirmProviderUsage && model.pricing !== 'completely_free')) &&
    (model.apiProviderId !== 'gemini' || plannerProviderId === 'gemini'),
  ).map((model) => '- ' + model.id + ': ' + model.name + ' (' + model.vendor + ', category: ' + model.categoryId + ', provider: ' + model.apiProviderId + ')').join('\n');
}

export interface ResolvedAttachmentInput {
  id: string;
  originalName: string;
  storageFilename: string;
  mimeType: string;
  fileKind: ChatAttachmentKind;
  extension: string;
  sizeBytes: number;
  extractedText: string | null;
  extractionSummary: string | null;
  processorModel: string | null;
}

export interface OrchestrateRequest {
  prompt: string;
  mode: OrchestrationMode;
  selectedModelIds?: string[];
  confirmProviderUsage?: boolean;
  history?: ProviderMessage[];
  userId?: number;
  attachments?: ResolvedAttachmentInput[];
  onStatus?: (message: string) => void;
  onPlan?: (plan: OrchestrationPlan) => void;
  onTextDelta?: (chunk: string) => void;
  signal?: AbortSignal;
}

export interface OrchestrateResult {
  content: string;
  plan: OrchestrationPlan;
  outputs: ModelOutputItem[];
  videoJob?: VideoJobRecord | null;
  aborted?: boolean;
}

async function prepareAttachmentContext(
  attachments: ResolvedAttachmentInput[],
  targetSupportsMultimodal: boolean,
  geminiReady: boolean,
  onStatus?: (msg: string) => void,
): Promise<{
  textContext: string;
  mediaParts: ProviderMediaPart[];
  notes: string[];
  blockedReason?: string;
}> {
  if (attachments.length === 0) {
    return { textContext: '', mediaParts: [], notes: [] };
  }

  const textSections: string[] = [];
  const mediaParts: ProviderMediaPart[] = [];
  const notes: string[] = [];

  for (const att of attachments) {
    const isBinaryMedia =
      att.fileKind === 'image' ||
      att.fileKind === 'video' ||
      att.extension === 'pdf';

    // Text-extracted files (TXT, MD, DOCX, CSV, XLSX, Code, Audio transcripts)
    if (att.extractedText !== null && att.extractedText !== undefined) {
      const headerLabel =
        att.fileKind === 'audio'
          ? `Audio Transcript (${att.originalName}, via ${att.processorModel || 'Gemini 3.5 Transcribe'})`
          : att.fileKind === 'code'
            ? `Code File (${att.originalName}, language: ${att.extension})`
            : att.fileKind === 'spreadsheet'
              ? `Spreadsheet (${att.originalName}, ${att.extractionSummary || 'parsed tables'})`
              : `Document (${att.originalName}, ${att.extractionSummary || 'extracted text'})`;

      textSections.push(`--- ${headerLabel} ---\n${att.extractedText}`);
      notes.push(`${att.originalName}: ${att.extractionSummary || 'text ready'}`);
      continue;
    }

    // Native binary media (Images, PDFs, Videos)
    if (isBinaryMedia) {
      if (!geminiReady) {
        return {
          textContext: '',
          mediaParts: [],
          notes,
          blockedReason: `Cannot analyze ${att.originalName} (${att.fileKind}) because no multimodal vision/document provider is configured on the server.`,
        };
      }

      const buf = await readUploadBuffer(att.storageFilename);

      if (targetSupportsMultimodal) {
        const blockType =
          att.fileKind === 'image'
            ? 'image'
            : att.fileKind === 'video'
              ? 'video'
              : 'document';
        mediaParts.push({
          type: blockType,
          mimeType: att.mimeType,
          base64Data: buf.toString('base64'),
          label: att.originalName,
        });
        notes.push(`${att.originalName}: sent natively to Gemini Helium (${blockType})`);
      } else {
        // Fallback extraction pipeline so non-multimodal third-party models still get real content
        onStatus?.(`Extracting content from ${att.originalName} via Gemini Helium…`);
        const extracted = await extractBinaryAttachmentWithGemini({
          fileKind: att.fileKind,
          mimeType: att.mimeType,
          buffer: buf,
          originalName: att.originalName,
        });
        textSections.push(
          `--- Extracted from ${att.fileKind.toUpperCase()} "${att.originalName}" (via Gemini Helium pipeline) ---\n${extracted}`,
        );
        notes.push(
          `${att.originalName}: pre-extracted via Gemini Helium because the selected model does not accept raw ${att.fileKind} files`,
        );
      }
      continue;
    }

    // Audio without transcript (should only happen if transcription failed earlier)
    if (att.fileKind === 'audio') {
      notes.push(`${att.originalName}: audio transcript unavailable`);
    }
  }

  return {
    textContext:
      textSections.length > 0
        ? `Attached file contents provided by the user:\n\n${textSections.join('\n\n')}`
        : '',
    mediaParts,
    notes,
  };
}

function buildAugmentedPrompt(userPrompt: string, textContext: string): string {
  if (!textContext) return userPrompt;
  return `${textContext}\n\n---\n\nUser request:\n${userPrompt}`;
}

function resolveExecutableTarget(
  recommendedProviderId: ProviderId | null,
  recommendedModelId: string | undefined,
  recommendedName: string,
  decryptedKeys: Map<ThirdPartyProviderId, string>,
  geminiReady: boolean,
  forceMultimodal: boolean,
  confirmProviderUsage: boolean,
): {
  canRunDirectly: boolean;
  providerId: ProviderId;
  modelId: string;
  modelName: string;
  apiKey?: string;
  substituted: boolean;
  substitutionNote?: string;
} {
  if (forceMultimodal && geminiReady) {
    return {
      canRunDirectly: true,
      providerId: 'gemini',
      modelId: 'gemini-helium',
      modelName: 'Gemini Helium (Multimodal)',
      substituted: recommendedProviderId !== 'gemini',
      substitutionNote:
        recommendedProviderId !== 'gemini'
          ? `Automatically routed to Gemini Helium to analyze attached images, PDFs, or videos natively.`
          : undefined,
    };
  }

  // Quota-limited providers can be used in Auto/Multi only after the user
  // explicitly confirms provider usage for this turn. Paid-only models remain blocked.
  const catalogEntry = findModelByApiTarget(recommendedProviderId, recommendedModelId);
  const confirmedLimitedFreeTarget =
    confirmProviderUsage && Boolean(catalogEntry) &&
    catalogEntry!.pricing !== 'completely_free' && catalogEntry!.pricing !== 'paid_only';
  if (
    catalogEntry?.pricing === 'paid_only' ||
    (recommendedProviderId && recommendedModelId &&
      !isAutoRunAllowedApiTarget(recommendedProviderId, recommendedModelId) &&
      !confirmedLimitedFreeTarget)
  ) {
    if (!geminiReady) {
      throw new Error(
        `${catalogEntry?.name ?? recommendedName} is not approved for automatic execution. Select it manually to review the provider's free-tier limits and approve potential charges.`,
      );
    }
    return {
      canRunDirectly: true,
      providerId: 'gemini',
      modelId: 'gemini-helium',
      modelName: 'Gemini Helium (Automatic Routing Safety Fallback)',
      substituted: true,
      substitutionNote: `${catalogEntry?.name ?? recommendedName} is not approved for automatic execution. Gemini Helium handled this task instead; no external provider was called.`,
    };
  }

  if (recommendedProviderId === 'gemini' && geminiReady) {
    const modelId = recommendedModelId || 'gemini-helium';
    return {
      canRunDirectly: true,
      providerId: 'gemini',
      modelId,
      modelName: MODEL_MAP[modelId]?.name || recommendedName,
      substituted: false,
    };
  }

  if (
    recommendedProviderId &&
    recommendedProviderId !== 'gemini' &&
    decryptedKeys.has(recommendedProviderId) &&
    recommendedModelId
  ) {
    return {
      canRunDirectly: true,
      providerId: recommendedProviderId,
      modelId: recommendedModelId,
      modelName: recommendedName,
      apiKey: decryptedKeys.get(recommendedProviderId),
      substituted: false,
    };
  }

  if (geminiReady) {
    const fallbackModelId = 'gemini-helium';
    return {
      canRunDirectly: true,
      providerId: 'gemini',
      modelId: fallbackModelId,
      modelName: 'Gemini Helium (Specialist Role)',
      substituted: true,
      substitutionNote: recommendedProviderId
        ? `${recommendedName} requires a configured ${recommendedProviderId} API key in User Settings. Executed via active server Gemini Helium.`
        : `${recommendedName} offers direct web access only. Executed via active server Gemini Helium.`,
    };
  }

  throw new Error('No AI providers are currently configured on the server.');
}

async function createOrchestrationPlan(
  prompt: string,
  mode: OrchestrationMode,
  connectedProviderIds: string[],
  attachments: ResolvedAttachmentInput[],
  plannerTarget: OrchestrationPlannerTarget,
  confirmProviderUsage: boolean,
): Promise<PlannerRawPlan> {
  const planner = getProviderAdapter(plannerTarget.providerId);
  const attachmentSummary =
    attachments.length > 0
      ? `\nAttached files (${attachments.length}):\n${attachments
          .map((a) => `- ${a.originalName} (${a.fileKind}, .${a.extension})`)
          .join('\n')}`
      : '';

  const plannerPrompt = `You are the Central AI Brain of the ALL AI ecosystem.
Analyze the user's request and decompose it into the optimal set of specialist subtasks.

Mode: ${mode}
Currently connected live API providers: ${connectedProviderIds.join(', ') || 'none'}
Available text-capable catalog models:
${buildTextCatalogSummary(connectedProviderIds, confirmProviderUsage, plannerTarget.providerId)}
${attachmentSummary}

Rules:
- If the prompt is simple and direct (or asks a focused question about uploaded file(s)) AND mode is "auto", return complexity "direct" with exactly 1 subtask.
- If the prompt is complex, multi-faceted, strategic, or mode is "multi", return complexity "multi_step" with 2 to 3 focused subtasks (e.g., Research, Strategy/Reasoning, Execution/Writing/Code).
- Always pick realistic catalog IDs strictly from the list above.
- If the user attached images, PDFs, or videos, prefer "gemini-helium" because it natively supports multimodal input.
- If the user asks about generating/editing videos or wants a video created, route to categoryId "video" and never claim ALL AI can only write scripts or storyboards.
- Keep rationale brief, clear, and honest.
- Return ONLY valid JSON matching this shape: {"intent":"...","complexity":"direct","summary":"...","subtasks":[{"role":"...","categoryId":"general","recommendedCatalogId":"...","task":"...","rationale":"..."}]}. Do not use Markdown fences or add commentary.

User request:
${prompt}`;

  const result = await planner.generate({
    modelId: plannerTarget.modelId,
    apiKey: plannerTarget.apiKey,
    prompt: plannerPrompt,
    jsonSchema: PLANNER_SCHEMA,
  });

  try {
    const cleaned = result.text.trim().replace(/^`{3}(?:json)?\s*/i, '').replace(/\s*`{3}$/i, '');
    const firstBrace = cleaned.indexOf('{');
    const lastBrace = cleaned.lastIndexOf('}');
    const parsed = JSON.parse(cleaned.slice(firstBrace, lastBrace + 1)) as PlannerRawPlan;
    if (!Array.isArray(parsed.subtasks) || parsed.subtasks.length === 0) {
      throw new Error('Empty subtasks');
    }
    return {
      intent: parsed.intent || 'General Request',
      complexity: parsed.complexity === 'multi_step' ? 'multi_step' : 'direct',
      summary: parsed.summary || 'Routed to the best available specialist model.',
      subtasks: parsed.subtasks.slice(0, 3),
    };
  } catch {
    return {
      intent: attachments.length > 0 ? 'File Analysis' : 'Direct Assistance',
      complexity: 'direct',
      summary: 'Handled directly by ' + plannerTarget.modelName + ' after structured planning output was unavailable.',
      subtasks: [
        {
          role: attachments.length > 0 ? 'Multimodal File Analyst' : 'General Specialist',
          categoryId: attachments.some((a) => a.fileKind === 'code')
            ? 'coding'
            : attachments.some((a) => a.fileKind === 'spreadsheet')
              ? 'data'
              : 'general',
          recommendedCatalogId: AI_MODELS.find((model) => model.apiProviderId === plannerTarget.providerId && model.apiModelId === plannerTarget.modelId)?.id ?? 'chatgpt-free',
          task: prompt,
          rationale: 'Used the connected free-tier planner because a structured specialist plan was unavailable.',
        },
      ],
    };
  }
}
export async function runOrchestration(req: OrchestrateRequest): Promise<OrchestrateResult> {
  const { statuses, decryptedKeys } = await resolveProvidersForUser(req.userId);
  const geminiReady = isGeminiConfigured();
  const connectedIds = statuses.filter((s) => s.connected).map((s) => s.id);
  const plannerTarget = selectOrchestrationPlannerTarget(
    connectedIds,
    decryptedKeys,
    geminiReady,
    req.confirmProviderUsage === true,
  );
  const attachments = req.attachments ?? [];
  const hasNativeBinaryMedia = attachments.some(
    (a) => a.fileKind === 'image' || a.fileKind === 'video' || a.extension === 'pdf',
  );

  if (connectedIds.length === 0) {
    throw new Error(
      'No AI providers are configured yet. Check your server Gemini key in Settings > Secrets or add a free-tier provider key in User Settings.',
    );
  }

  // ---- CROSS-MODE VIDEO CAPABILITY ROUTING ----
  // Run this before Manual and Compare so a capability question is answered by
  // ALL AI's own video router instead of a text-only model or side-by-side chat model.
  // The video tool only auto-dispatches truly zero-cost hosted providers; any provider
  // that may consume credits or money is sent to Video Studio for one-time consent.
  if (plannerTarget && attachments.length === 0) {
    req.onStatus?.('Checking video capabilities…');
    const videoIntent = await detectVideoIntent(req.prompt, plannerTarget);
    if (videoIntent.intent !== 'none') {
      req.onStatus?.(
        videoIntent.intent === 'generate_video'
          ? 'Routing video request to the safe video workflow…'
          : 'Checking connected video generation capabilities…',
      );
      const videoRes = await runVideoToolFromChat({
        userPrompt: req.prompt,
        analysis: videoIntent,
        userId: req.userId,
        decryptedKeys,
      });

      if (videoRes.handled) {
        const stepId = 'video-tool-1';
        const step: DelegationStep = {
          id: stepId,
          role:
            videoIntent.intent === 'generate_video'
              ? 'Video Generation Router'
              : 'Video Capability Router',
          categoryId: 'video',
          task: req.prompt,
          recommendedModelName: videoRes.executedModelName,
          recommendedProviderId: videoRes.executedProviderId,
          executedProviderId: videoRes.executedProviderId,
          executedModelId: videoRes.executedModelId,
          executedModelName: videoRes.executedModelName,
          rationale: videoRes.rationale,
          substituted: false,
          status: videoRes.status,
          latencyMs: videoRes.latencyMs,
          inputTokensEst: videoRes.inputTokensEst,
          outputTokensEst: videoRes.outputTokensEst,
        };

        const outputStatus =
          videoRes.status === 'completed'
            ? 'ok'
            : videoRes.status === 'unconfigured'
              ? 'unconfigured'
              : 'error';

        const plan: OrchestrationPlan = {
          intent:
            videoIntent.intent === 'generate_video'
              ? 'Video Generation Routing'
              : 'Video Capability Check',
          complexity: 'direct',
          summary: videoRes.rationale,
          steps: [step],
          videoJobId: videoRes.videoJob?.id ?? null,
          actionLinks: videoRes.actionLinks,
        };
        req.onPlan?.(plan);
        req.onTextDelta?.(videoRes.responseText);

        return {
          content: videoRes.responseText,
          plan,
          outputs: [
            {
              stepId,
              role: step.role,
              providerId: videoRes.executedProviderId,
              modelId: videoRes.executedModelId,
              modelName: videoRes.executedModelName,
              content: videoRes.responseText,
              status: outputStatus,
              latencyMs: videoRes.latencyMs,
              inputTokensEst: videoRes.inputTokensEst,
              outputTokensEst: videoRes.outputTokensEst,
            },
          ],
          videoJob: videoRes.videoJob ?? null,
        };
      }
    }
  }

  // ---- MANUAL MODE: send directly to one selected model ----
  if (req.mode === 'manual') {
    const targetId = req.selectedModelIds?.[0] || 'gemini-helium';
    const entry = MODEL_MAP[targetId] ?? MODEL_MAP['gemini-helium'];
    if (requiresProviderUsageConfirmation(entry) && !req.confirmProviderUsage) {
      throw new Error(
        `${entry.name} uses a limited-free or paid API. Review its free-tier limits and current plan, then confirm potential provider charges in the workspace before sending.`,
      );
    }

    const providerId = entry.apiProviderId;
    const isConnected =
      providerId === 'gemini'
        ? geminiReady
        : providerId
          ? decryptedKeys.has(providerId)
          : false;

    if (!providerId || !isConnected || !entry.apiModelId) {
      const reason = !providerId
        ? `${entry.name} is available via direct web access only and cannot be invoked through an API here.`
        : `${entry.name} requires your ${providerId} API key. Add it in User Settings > Connected Providers to run it live.`;
      req.onTextDelta?.(reason);
      return {
        content: reason,
        plan: {
          intent: 'Manual Model Run',
          complexity: 'direct',
          summary: `${entry.name} is not connected for live API calls.`,
          steps: [
            {
              id: 'manual-1',
              role: 'Selected Model',
              categoryId: entry.categoryId,
              task: req.prompt,
              recommendedModelName: entry.name,
              recommendedProviderId: providerId,
              executedProviderId: providerId ?? 'gemini',
              executedModelId: entry.apiModelId ?? entry.id,
              executedModelName: entry.name,
              rationale: 'Explicitly selected by you in Manual mode.',
              substituted: false,
              status: 'unconfigured',
              latencyMs: 0,
              inputTokensEst: 0,
              outputTokensEst: 0,
            },
          ],
        },
        outputs: [
          {
            stepId: 'manual-1',
            role: 'Selected Model',
            providerId: providerId ?? 'gemini',
            modelId: entry.apiModelId ?? entry.id,
            modelName: entry.name,
            content: reason,
            status: 'unconfigured',
            errorMessage: reason,
            latencyMs: 0,
            inputTokensEst: 0,
            outputTokensEst: 0,
          },
        ],
      };
    }

    const supportsNativeMultimodal = providerId === 'gemini';
    const prep = await prepareAttachmentContext(
      attachments,
      supportsNativeMultimodal,
      geminiReady,
      req.onStatus,
    );
    if (prep.blockedReason) {
      throw new Error(prep.blockedReason);
    }

    req.onStatus?.(`Sending request to ${entry.name}…`);
    const adapter = getProviderAdapter(providerId);
    const res = await adapter.generate({
      modelId: entry.apiModelId,
      prompt: buildAugmentedPrompt(req.prompt, prep.textContext),
      history: req.history,
      mediaParts: prep.mediaParts,
      apiKey: providerId !== 'gemini' ? decryptedKeys.get(providerId) : undefined,
      systemInstruction: `You are ${entry.name}, responding inside the ALL AI unified ecosystem. Provide clear, accurate, well-structured answers in Markdown. When analyzing uploaded files, cite exact details from the files and never invent content you cannot see.`,
      onTextDelta: providerId === 'gemini' ? req.onTextDelta : undefined,
      signal: req.signal,
    });
    if (providerId !== 'gemini' && res.text) {
      req.onTextDelta?.(res.text);
    }

    const pipelineNote =
      prep.notes.length > 0 ? ` · Attachments: ${prep.notes.join('; ')}` : '';

    const step: DelegationStep = {
      id: 'manual-1',
      role: attachments.length > 0 ? 'Direct Multimodal Execution' : 'Direct Model Execution',
      categoryId: entry.categoryId,
      task: req.prompt,
      recommendedModelName: entry.name,
      recommendedProviderId: providerId,
      executedProviderId: providerId,
      executedModelId: res.modelId,
      executedModelName: entry.name,
      rationale: `Explicitly chosen by you in Manual mode${pipelineNote}.`,
      substituted: false,
      status: 'completed',
      latencyMs: res.latencyMs,
      inputTokensEst: res.inputTokensEst,
      outputTokensEst: res.outputTokensEst,
    };

    const plan: OrchestrationPlan = {
      intent: attachments.length > 0 ? 'File Analysis (Manual)' : 'Manual Model Run',
      complexity: 'direct',
      summary: `Executed directly with ${entry.name}.`,
      steps: [step],
    };
    req.onPlan?.(plan);

    return {
      content: res.text,
      plan,
      outputs: [
        {
          stepId: step.id,
          role: step.role,
          providerId: res.providerId,
          modelId: res.modelId,
          modelName: entry.name,
          content: res.text,
          status: 'ok',
          latencyMs: res.latencyMs,
          inputTokensEst: res.inputTokensEst,
          outputTokensEst: res.outputTokensEst,
        },
      ],
      aborted: res.aborted,
    };
  }

  // ---- COMPARE MODE: run same prompt across 2–3 models side-by-side ----
  if (req.mode === 'compare') {
    const requested = (req.selectedModelIds ?? []).filter(Boolean).slice(0, 3);
    const targetIds =
      requested.length >= 2 ? requested : ['gemini-helium', 'gemini-3.5-flash-lite'];
    const providerUsageTargets = targetIds
      .map((id) => MODEL_MAP[id])
      .filter((entry) => requiresProviderUsageConfirmation(entry));
    if (providerUsageTargets.length > 0 && !req.confirmProviderUsage) {
      throw new Error(
        `This comparison includes models with limited-free or paid API usage: ${providerUsageTargets.map((entry) => entry.name).join(', ')}. Review their provider limits and confirm potential charges before sending.`,
      );
    }

    const textPrep = await prepareAttachmentContext(attachments, false, geminiReady, req.onStatus);
    const multiPrep = geminiReady
      ? await prepareAttachmentContext(attachments, true, geminiReady, req.onStatus)
      : textPrep;

    req.onStatus?.(`Dispatching prompt to ${targetIds.length} models in parallel…`);

    const results = await Promise.all(
      targetIds.map(async (id, idx): Promise<{ step: DelegationStep; output: ModelOutputItem }> => {
        const entry = MODEL_MAP[id];
        const stepId = `cmp-${idx + 1}`;
        if (!entry) {
          return {
            step: {
              id: stepId,
              role: `Model ${idx + 1}`,
              categoryId: 'general',
              task: req.prompt,
              recommendedModelName: id,
              recommendedProviderId: null,
              executedProviderId: 'gemini',
              executedModelId: id,
              executedModelName: id,
              rationale: 'Model not found in catalog.',
              substituted: false,
              status: 'unconfigured',
              latencyMs: 0,
              inputTokensEst: 0,
              outputTokensEst: 0,
            },
            output: {
              stepId,
              role: `Model ${idx + 1}`,
              providerId: 'gemini',
              modelId: id,
              modelName: id,
              content: '',
              status: 'unconfigured',
              errorMessage: 'Model not found in catalog.',
              latencyMs: 0,
              inputTokensEst: 0,
              outputTokensEst: 0,
            },
          };
        }

        const providerId = entry.apiProviderId;
        const isConnected =
          providerId === 'gemini'
            ? geminiReady
            : providerId
              ? decryptedKeys.has(providerId)
              : false;

        if (!providerId || !isConnected || !entry.apiModelId) {
          const msg = !providerId
            ? `Direct web access only — open ${entry.name} externally to test.`
            : `Not connected. Add your ${providerId} API key in User Settings to compare live.`;
          return {
            step: {
              id: stepId,
              role: `Comparison ${idx + 1}`,
              categoryId: entry.categoryId,
              task: req.prompt,
              recommendedModelName: entry.name,
              recommendedProviderId: providerId,
              executedProviderId: providerId ?? 'gemini',
              executedModelId: entry.apiModelId ?? entry.id,
              executedModelName: entry.name,
              rationale: 'Selected for side-by-side comparison.',
              substituted: false,
              status: 'unconfigured',
              latencyMs: 0,
              inputTokensEst: 0,
              outputTokensEst: 0,
            },
            output: {
              stepId,
              role: `Comparison ${idx + 1}`,
              providerId: providerId ?? 'gemini',
              modelId: entry.apiModelId ?? entry.id,
              modelName: entry.name,
              content: msg,
              status: 'unconfigured',
              errorMessage: msg,
              latencyMs: 0,
              inputTokensEst: 0,
              outputTokensEst: 0,
            },
          };
        }

        const prep = providerId === 'gemini' ? multiPrep : textPrep;
        try {
          const adapter = getProviderAdapter(providerId);
          const res = await adapter.generate({
            modelId: entry.apiModelId,
            prompt: buildAugmentedPrompt(req.prompt, prep.textContext),
            history: req.history,
            mediaParts: prep.mediaParts,
            apiKey: providerId !== 'gemini' ? decryptedKeys.get(providerId) : undefined,
            systemInstruction:
              'Provide a clear, thorough, concise answer formatted in Markdown. Cite exact facts from attached files when provided.',
            signal: req.signal,
          });
          return {
            step: {
              id: stepId,
              role: `Comparison ${idx + 1}`,
              categoryId: entry.categoryId,
              task: req.prompt,
              recommendedModelName: entry.name,
              recommendedProviderId: providerId,
              executedProviderId: providerId,
              executedModelId: res.modelId,
              executedModelName: entry.name,
              rationale: 'Selected for side-by-side comparison.',
              substituted: false,
              status: 'completed',
              latencyMs: res.latencyMs,
              inputTokensEst: res.inputTokensEst,
              outputTokensEst: res.outputTokensEst,
            },
            output: {
              stepId,
              role: `Comparison ${idx + 1}`,
              providerId,
              modelId: res.modelId,
              modelName: entry.name,
              content: res.text,
              status: 'ok',
              latencyMs: res.latencyMs,
              inputTokensEst: res.inputTokensEst,
              outputTokensEst: res.outputTokensEst,
            },
          };
        } catch (error) {
          const errMsg = error instanceof Error ? error.message : 'Model request failed.';
          return {
            step: {
              id: stepId,
              role: `Comparison ${idx + 1}`,
              categoryId: entry.categoryId,
              task: req.prompt,
              recommendedModelName: entry.name,
              recommendedProviderId: providerId,
              executedProviderId: providerId,
              executedModelId: entry.apiModelId,
              executedModelName: entry.name,
              rationale: 'Selected for side-by-side comparison.',
              substituted: false,
              status: 'error',
              latencyMs: 0,
              inputTokensEst: 0,
              outputTokensEst: 0,
            },
            output: {
              stepId,
              role: `Comparison ${idx + 1}`,
              providerId,
              modelId: entry.apiModelId,
              modelName: entry.name,
              content: errMsg,
              status: 'error',
              errorMessage: errMsg,
              latencyMs: 0,
              inputTokensEst: 0,
              outputTokensEst: 0,
            },
          };
        }
      }),
    );

    const steps = results.map((r) => r.step);
    const outputs = results.map((r) => r.output);
    const okCount = outputs.filter((o) => o.status === 'ok').length;
    const summaryText =
      okCount > 0
        ? `Side-by-side comparison completed across ${okCount} active model${okCount === 1 ? '' : 's'} (${outputs.length} total selected). Inspect each response column below.`
        : 'None of the selected models returned a live response. Check provider connections in User Settings.';

    req.onTextDelta?.(summaryText);
    const plan: OrchestrationPlan = {
      intent: 'Side-by-Side Comparison',
      complexity: 'multi_step',
      summary: `Dispatched the same prompt to ${outputs.map((o) => o.modelName).join(', ')} in parallel.`,
      steps,
    };
    req.onPlan?.(plan);

    return { content: summaryText, plan, outputs };
  }

  // ---- AUTO & MULTI-MODEL COLLABORATION MODES ----
  req.onStatus?.(
    attachments.length > 0
      ? `Analyzing ${attachments.length} attached file${attachments.length === 1 ? '' : 's'} & planning…`
      : 'Analyzing task & selecting specialist models…',
  );

  // Fast path: Auto mode with attachments goes directly to Gemini Helium for minimal latency & native multimodal understanding
  // Use Gemini directly only for native binary multimodal analysis. Text planning
  // otherwise prefers a connected zero-cost router, then other explicitly approved providers.

  const rawPlan =
    geminiReady && req.mode === 'auto' && attachments.length > 0 && hasNativeBinaryMedia
      ? {
          intent: 'Multimodal File Analysis',
          complexity: 'direct' as const,
          summary: `Routed to Gemini Helium for native multimodal analysis of ${attachments.length} attached file${attachments.length === 1 ? '' : 's'}.`,
          subtasks: [
            {
              role: attachments.some((a) => a.fileKind === 'code') ? 'Code & Technical Analyst' : attachments.some((a) => a.fileKind === 'spreadsheet') ? 'Spreadsheet Data Analyst' : attachments.some((a) => a.fileKind === 'image') ? 'Vision Analyst' : 'Document Analyst',
              categoryId: (attachments.some((a) => a.fileKind === 'code') ? 'coding' : attachments.some((a) => a.fileKind === 'spreadsheet') ? 'data' : attachments.some((a) => a.fileKind === 'image') ? 'image' : attachments.some((a) => a.fileKind === 'video') ? 'video' : 'documents') as CategoryId,
              recommendedCatalogId: 'gemini-helium',
              task: req.prompt,
              rationale: 'Selected Gemini for native image, PDF, or video understanding.',
            },
          ],
        }
      : plannerTarget
        ? await createOrchestrationPlan(req.prompt, req.mode, connectedIds, attachments, plannerTarget, req.confirmProviderUsage === true)
        : (() => { throw new Error('No approved automatic text model is available. Connect OpenRouter Free, or confirm a limited-free provider in this turn. You can also choose a connected model in Manual mode.'); })();
  const singleStepStream = rawPlan.subtasks.length === 1;

  // Prepare attachment payload once
  const prepGemini = await prepareAttachmentContext(attachments, true, geminiReady, req.onStatus);
  if (prepGemini.blockedReason && !geminiReady) {
    throw new Error(prepGemini.blockedReason);
  }
  const prepText =
    prepGemini.mediaParts.length > 0 && rawPlan.subtasks.some((s) => MODEL_MAP[s.recommendedCatalogId]?.apiProviderId !== 'gemini')
      ? await prepareAttachmentContext(attachments, false, geminiReady, req.onStatus)
      : prepGemini;

  if (singleStepStream) {
    req.onStatus?.('Generating response…');
  } else {
    req.onStatus?.(`Running ${rawPlan.subtasks.length} specialist subtasks in parallel…`);
  }

  let aborted = false;
  const subtaskExecutions = await Promise.all(
    rawPlan.subtasks.map(async (sub, idx): Promise<{ step: DelegationStep; output: ModelOutputItem }> => {
      const stepId = `step-${idx + 1}`;
      const catalogEntry = MODEL_MAP[sub.recommendedCatalogId];
      const recommendedName = catalogEntry?.name || sub.recommendedCatalogId;
      const recommendedProviderId = catalogEntry?.apiProviderId ?? null;
      const recommendedModelId = catalogEntry?.apiModelId;

      try {
        const target = resolveExecutableTarget(
          recommendedProviderId,
          recommendedModelId,
          recommendedName,
          decryptedKeys,
          geminiReady,
          hasNativeBinaryMedia && singleStepStream,
          req.confirmProviderUsage === true,
        );

        const prep = target.providerId === 'gemini' ? prepGemini : prepText;
        const adapter = getProviderAdapter(target.providerId);
        const sysPrompt = singleStepStream
          ? `You are acting as the "${sub.role}" specialist inside the ALL AI unified ecosystem. Answer thoroughly, accurately, and concisely in well-structured Markdown. Use fenced code blocks with language tags for code. When answering about uploaded files, rely strictly on the actual file content provided and never invent missing details.`
          : `You are acting as the "${sub.role}" specialist inside a multi-model AI collaboration. Focus strictly on your assigned subtask and produce crisp, high-signal Markdown output that can be synthesized with other specialists' work.`;

        const res = await adapter.generate({
          modelId: target.modelId,
          systemInstruction: sysPrompt,
          prompt: buildAugmentedPrompt(
            singleStepStream
              ? req.prompt
              : `User overall goal: ${req.prompt}\n\nYour assigned subtask (${sub.role}): ${sub.task}`,
            prep.textContext,
          ),
          history: singleStepStream ? req.history : undefined,
          mediaParts: prep.mediaParts,
          apiKey: target.apiKey,
          onTextDelta: singleStepStream && target.providerId === 'gemini' ? req.onTextDelta : undefined,
          signal: req.signal,
        });

        if (singleStepStream && target.providerId !== 'gemini' && res.text) {
          req.onTextDelta?.(res.text);
        }
        if (res.aborted) aborted = true;

        const attachNote =
          prep.notes.length > 0 ? ` (${prep.notes.join('; ')})` : '';

        const step: DelegationStep = {
          id: stepId,
          role: sub.role,
          categoryId: sub.categoryId,
          task: sub.task,
          recommendedModelName: recommendedName,
          recommendedProviderId,
          executedProviderId: res.providerId,
          executedModelId: res.modelId,
          executedModelName: target.modelName,
          rationale: `${sub.rationale}${attachNote}`,
          substituted: target.substituted,
          substitutionNote: target.substitutionNote,
          status: 'completed',
          latencyMs: res.latencyMs,
          inputTokensEst: res.inputTokensEst,
          outputTokensEst: res.outputTokensEst,
        };

        return {
          step,
          output: {
            stepId,
            role: sub.role,
            providerId: res.providerId,
            modelId: res.modelId,
            modelName: target.modelName,
            content: res.text,
            status: 'ok',
            latencyMs: res.latencyMs,
            inputTokensEst: res.inputTokensEst,
            outputTokensEst: res.outputTokensEst,
            substituted: target.substituted,
            substitutionNote: target.substitutionNote,
          },
        };
      } catch (error) {
        const errMsg = error instanceof Error ? error.message : 'Subtask execution failed.';
        const step: DelegationStep = {
          id: stepId,
          role: sub.role,
          categoryId: sub.categoryId,
          task: sub.task,
          recommendedModelName: recommendedName,
          recommendedProviderId,
          executedProviderId: recommendedProviderId ?? 'gemini',
          executedModelId: recommendedModelId ?? 'gemini-helium',
          executedModelName: recommendedName,
          rationale: sub.rationale,
          substituted: false,
          status: 'error',
          latencyMs: 0,
          inputTokensEst: 0,
          outputTokensEst: 0,
        };
        return {
          step,
          output: {
            stepId,
            role: sub.role,
            providerId: recommendedProviderId ?? 'gemini',
            modelId: recommendedModelId ?? 'gemini-helium',
            modelName: recommendedName,
            content: errMsg,
            status: 'error',
            errorMessage: errMsg,
            latencyMs: 0,
            inputTokensEst: 0,
            outputTokensEst: 0,
          },
        };
      }
    }),
  );

  const steps = subtaskExecutions.map((x) => x.step);
  const outputs = subtaskExecutions.map((x) => x.output);
  const completedOutputs = outputs.filter((o) => o.status === 'ok');

  if (completedOutputs.length === 0) {
    throw new Error(outputs[0]?.errorMessage || 'All delegated subtasks failed.');
  }

  let finalContent = completedOutputs[0].content;

  // Synthesize when 2+ specialist subtasks ran and Gemini is available
  if (completedOutputs.length > 1 && plannerTarget && !req.signal?.aborted) {
    req.onStatus?.('Synthesizing specialist outputs…');
    const synthesisAdapter = getProviderAdapter(plannerTarget.providerId);
    const specialistBundle = completedOutputs
      .map((o) => `### Specialist: ${o.role} (Executed by: ${o.modelName})\n${o.content}`)
      .join('\n\n---\n\n');

    const synthesis = await synthesisAdapter.generate({
      modelId: plannerTarget.modelId,
      apiKey: plannerTarget.apiKey,
      systemInstruction:
        'You are the Central AI Brain of ALL AI. Combine the specialist contributions into one cohesive, executive-quality Markdown response. Eliminate repetition, resolve conflicts clearly, and organize the deliverable logically. Do not invent fake metrics or claim unconfigured tools executed.',
      prompt: `User request: ${req.prompt}\n\nSpecialist outputs:\n\n${specialistBundle}`,
      onTextDelta: req.onTextDelta,
      signal: req.signal,
    });
    finalContent = synthesis.text || finalContent;
    if (synthesis.aborted) aborted = true;
  } else if (completedOutputs.length > 1) {
    finalContent = completedOutputs
      .map((o) => `## ${o.role} (${o.modelName})\n\n${o.content}`)
      .join('\n\n---\n\n');
    req.onTextDelta?.(finalContent);
  }

  const plan: OrchestrationPlan = {
    intent: rawPlan.intent,
    complexity: rawPlan.complexity,
    summary: rawPlan.summary,
    steps,
  };
  req.onPlan?.(plan);

  return {
    content: finalContent,
    plan,
    outputs,
    aborted,
  };
}
