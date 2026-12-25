import {
  AlertCircle,
  ArrowDown,
  ArrowUp,
  Columns2,
  Eraser,
  GitBranch,
  History,
  Image as ImageIcon,
  Layers,
  Loader2,
  Paperclip,
  Plus,
  Search,
  Square,
  Trash2,
  Upload,
  UserCheck,
  X,
} from 'lucide-react';
import {
  useCallback,
  useEffect,
  useMemo,
  useRef,
  useState,
  type ClipboardEvent,
  type DragEvent,
  type FormEvent,
} from 'react';
import type { User } from 'firebase/auth';
import {
  AttachmentModal,
  formatBytes,
  getAttachmentIcon,
} from '../components/AttachmentModal.tsx';
import { ChatMessageItem } from '../components/ChatMessageItem.tsx';
import { getUploadBatchValidationError } from '../server/attachments/uploadLimits.ts';
import { AI_MODELS, requiresProviderUsageConfirmation } from '../data/catalog.ts';
import {
  clearConversationApi,
  deleteAttachmentApi,
  deleteConversation,
  fetchConversationDetail,
  fetchConversations,
  streamOrchestrateApi,
  truncateConversationApi,
  uploadAttachmentsApi,
} from '../lib/api.ts';
import type {
  AiModelEntry,
  ChatAttachmentRecord,
  ChatMessageRecord,
  ConversationSummary,
  OrchestrationMode,
  OrchestrationPlan,
  ProviderStatus,
} from '../types/ecosystem.ts';

interface WorkspaceProps {
  user: User | null;
  providers: ProviderStatus[];
  pendingPrompt: string | null;
  onConsumePendingPrompt: () => void;
  initialMode?: OrchestrationMode;
  initialModelIds?: string[];
  initialConversationId?: string | null;
  newSessionSignal: number;
  onUsedModels: (modelIds: string[]) => void;
  onSignIn: () => void;
  onOpenSettings: () => void;
  onOpenVideoStudio?: () => void;
}

const MODE_OPTIONS: {
  id: OrchestrationMode;
  label: string;
  desc: string;
  icon: typeof GitBranch;
}[] = [
  {
    id: 'auto',
    label: 'Auto',
    desc: 'Central AI analyzes your prompt and attached files, selects the optimal model, and streams the answer.',
    icon: GitBranch,
  },
  {
    id: 'manual',
    label: 'Manual',
    desc: 'Route directly to a single selected model, with automatic extraction when files need pre-processing.',
    icon: UserCheck,
  },
  {
    id: 'multi',
    label: 'Multi-Model',
    desc: 'Decompose complex tasks across 2–3 specialist roles in parallel and synthesize one response.',
    icon: Layers,
  },
  {
    id: 'compare',
    label: 'Compare',
    desc: 'Run the exact same prompt and files across 2–3 models side-by-side.',
    icon: Columns2,
  },
];

const ACCEPTED_FILES =
  '.pdf,.docx,.txt,.md,.csv,.xlsx,.png,.jpg,.jpeg,.webp,.py,.js,.ts,.html,.css,.json,.sql,.mp3,.wav,.m4a,.mp4,.webm';

const ACCEPTED_IMAGES = '.png,.jpg,.jpeg,.webp,image/png,image/jpeg,image/webp';

export function Workspace({
  user,
  providers,
  pendingPrompt,
  onConsumePendingPrompt,
  initialMode = 'auto',
  initialModelIds,
  initialConversationId = null,
  newSessionSignal,
  onUsedModels,
  onSignIn,
  onOpenSettings,
  onOpenVideoStudio,
}: WorkspaceProps) {
  const [mode, setMode] = useState<OrchestrationMode>(initialMode);
  const [selectedModels, setSelectedModels] = useState<string[]>(
    initialModelIds && initialModelIds.length > 0
      ? initialModelIds
      : ['gemini-helium', 'gemini-3.5-flash-lite'],
  );
  const [conversationId, setConversationId] = useState<string | null>(initialConversationId);
  const [conversations, setConversations] = useState<ConversationSummary[]>([]);
  const [historyLoading, setHistoryLoading] = useState(false);
  const [historySearch, setHistorySearch] = useState('');
  const [showHistoryDrawer, setShowHistoryDrawer] = useState(false);

  const [messages, setMessages] = useState<ChatMessageRecord[]>([]);
  const [conversationAttachments, setConversationAttachments] = useState<ChatAttachmentRecord[]>([]);
  const [pendingAttachments, setPendingAttachments] = useState<ChatAttachmentRecord[]>([]);
  const [guestTokens, setGuestTokens] = useState<Record<string, string>>({});
  const [uploadingFiles, setUploadingFiles] = useState(false);
  const [inspectedAttachment, setInspectedAttachment] = useState<ChatAttachmentRecord | null>(null);

  const [input, setInput] = useState('');
  const [sending, setSending] = useState(false);
  const [streamingMsgId, setStreamingMsgId] = useState<string | null>(null);
  const [streamingStatus, setStreamingStatus] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [isDragging, setIsDragging] = useState(false);
  const [showJumpToBottom, setShowJumpToBottom] = useState(false);
  const [clearingConfirm, setClearingConfirm] = useState(false);
  const [usageConfirmation, setUsageConfirmation] = useState<{
    models: AiModelEntry[];
  } | null>(null);

  const scrollContainerRef = useRef<HTMLDivElement>(null);
  const messagesEndRef = useRef<HTMLDivElement>(null);
  const isNearBottomRef = useRef(true);
  const abortControllerRef = useRef<AbortController | null>(null);
  const fileInputRef = useRef<HTMLInputElement>(null);
  const imageInputRef = useRef<HTMLInputElement>(null);
  const textareaRef = useRef<HTMLTextAreaElement>(null);
  const dragCounterRef = useRef(0);
  const usageConfirmationResolverRef = useRef<((accepted: boolean) => void) | null>(null);

  const textModels = useMemo(() => AI_MODELS.filter((m) => m.supportsTextChat), []);
  const connectedProviderIds = useMemo(
    () => new Set(providers.filter((p) => p.connected).map((p) => p.id)),
    [providers],
  );

  const filteredConversations = useMemo(() => {
    const q = historySearch.trim().toLowerCase();
    if (!q) return conversations;
    return conversations.filter((c) => c.title.toLowerCase().includes(q));
  }, [conversations, historySearch]);

  useEffect(() => () => {
    usageConfirmationResolverRef.current?.(false);
    usageConfirmationResolverRef.current = null;
  }, []);

  // Auto-resize multiline composer textarea
  useEffect(() => {
    const el = textareaRef.current;
    if (!el) return;
    el.style.height = 'auto';
    el.style.height = `${Math.min(el.scrollHeight, 200)}px`;
  }, [input]);

  useEffect(() => {
    if (initialMode) setMode(initialMode);
  }, [initialMode]);

  useEffect(() => {
    if (initialModelIds && initialModelIds.length > 0) {
      setSelectedModels(initialModelIds);
    }
  }, [initialModelIds]);

  // Reset on "New Session" click from TopBar
  const lastResetRef = useRef(newSessionSignal);
  useEffect(() => {
    if (newSessionSignal !== lastResetRef.current) {
      lastResetRef.current = newSessionSignal;
      handleNewConversation();
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [newSessionSignal]);

  // Load saved conversations when signed in
  useEffect(() => {
    if (!user) {
      setConversations([]);
      return;
    }
    let cancelled = false;
    setHistoryLoading(true);
    fetchConversations()
      .then((list) => {
        if (!cancelled) setConversations(list);
      })
      .catch((err) => {
        console.error('Failed to load conversations:', err);
      })
      .finally(() => {
        if (!cancelled) setHistoryLoading(false);
      });
    return () => {
      cancelled = true;
    };
  }, [user]);

  useEffect(() => {
    if (!user || !initialConversationId) return;
    void handleOpenConversation(initialConversationId);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [user, initialConversationId]);

  const scrollToBottom = useCallback((smooth = true) => {
    messagesEndRef.current?.scrollIntoView({ behavior: smooth ? 'smooth' : 'auto' });
  }, []);

  const handleScroll = () => {
    const el = scrollContainerRef.current;
    if (!el) return;
    const distance = el.scrollHeight - el.scrollTop - el.clientHeight;
    const near = distance < 140;
    isNearBottomRef.current = near;
    setShowJumpToBottom(!near && messages.length > 0);
  };

  // Auto-scroll only when user is already near bottom
  useEffect(() => {
    if (isNearBottomRef.current) {
      scrollToBottom(!streamingMsgId);
    }
  }, [messages, streamingMsgId, scrollToBottom]);

  const handleNewConversation = () => {
    abortControllerRef.current?.abort();
    setConversationId(null);
    setMessages([]);
    setConversationAttachments([]);
    setPendingAttachments([]);
    setError(null);
    setSending(false);
    setStreamingMsgId(null);
    setStreamingStatus(null);
    setClearingConfirm(false);
    setShowHistoryDrawer(false);
  };

  const handleOpenConversation = async (id: string) => {
    setError(null);
    setClearingConfirm(false);
    abortControllerRef.current?.abort();
    try {
      const detail = await fetchConversationDetail(id);
      setConversationId(detail.id);
      setMode(detail.mode);
      if (detail.selectedModels.length > 0) {
        setSelectedModels(detail.selectedModels);
      }
      setMessages(detail.messages);
      setConversationAttachments(detail.attachments ?? []);
      setPendingAttachments([]);
      setShowHistoryDrawer(false);
      isNearBottomRef.current = true;
      window.setTimeout(() => scrollToBottom(false), 60);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to load conversation.');
    }
  };

  const handleDeleteConversation = async (id: string) => {
    try {
      await deleteConversation(id);
      setConversations((prev) => prev.filter((c) => c.id !== id));
      if (conversationId === id) {
        handleNewConversation();
      }
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to delete conversation.');
    }
  };

  const handleClearConversation = async () => {
    setError(null);
    try {
      if (user && conversationId) {
        await clearConversationApi(conversationId);
        setConversations((prev) =>
          prev.map((c) => (c.id === conversationId ? { ...c, attachmentCount: 0 } : c)),
        );
      }
      setMessages([]);
      setConversationAttachments([]);
      setPendingAttachments([]);
      setClearingConfirm(false);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to clear conversation.');
    }
  };

  const handleToggleCompareModel = (modelId: string) => {
    if (mode === 'manual') {
      setSelectedModels([modelId]);
      return;
    }
    setSelectedModels((prev) => {
      if (prev.includes(modelId)) {
        if (prev.length <= 1) return prev;
        return prev.filter((id) => id !== modelId);
      }
      if (prev.length >= 3) {
        return [...prev.slice(1), modelId];
      }
      return [...prev, modelId];
    });
  };

  const handleUploadFiles = async (fileList: File[]) => {
    if (fileList.length === 0) return;
    const uploadValidationError = getUploadBatchValidationError([
      ...pendingAttachments.map((attachment) => attachment.sizeBytes),
      ...fileList.map((file) => file.size),
    ]);
    if (uploadValidationError) {
      setError(uploadValidationError);
      return;
    }
    setError(null);
    setUploadingFiles(true);
    try {
      const res = await uploadAttachmentsApi(fileList, conversationId);
      setPendingAttachments((prev) => [...prev, ...res.attachments]);
      if (res.guestTokens && Object.keys(res.guestTokens).length > 0) {
        setGuestTokens((prev) => ({ ...prev, ...res.guestTokens }));
      }
      if (res.warnings && res.warnings.length > 0) {
        setError(res.warnings.join(' '));
      }
    } catch (err) {
      setError(err instanceof Error ? err.message : 'File upload failed.');
    } finally {
      setUploadingFiles(false);
    }
  };

  const handleRemovePendingAttachment = async (att: ChatAttachmentRecord) => {
    setPendingAttachments((prev) => prev.filter((a) => a.id !== att.id));
    try {
      await deleteAttachmentApi(att.id, guestTokens[att.id]);
    } catch {
      // non-blocking cleanup
    }
  };

  const handleDeleteStoredAttachment = async (att: ChatAttachmentRecord) => {
    try {
      await deleteAttachmentApi(att.id, guestTokens[att.id]);
      setPendingAttachments((prev) => prev.filter((a) => a.id !== att.id));
      setConversationAttachments((prev) => prev.filter((a) => a.id !== att.id));
      setMessages((prev) =>
        prev.map((m) =>
          m.attachments ? { ...m, attachments: m.attachments.filter((a) => a.id !== att.id) } : m,
        ),
      );
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Could not delete attachment.');
    }
  };

  const handleStopGeneration = () => {
    abortControllerRef.current?.abort();
  };

  const requestProviderUsageConfirmation = (models: AiModelEntry[]) =>
    new Promise<boolean>((resolve) => {
      usageConfirmationResolverRef.current = resolve;
      setUsageConfirmation({ models });
    });

  const finishProviderUsageConfirmation = (accepted: boolean) => {
    const resolve = usageConfirmationResolverRef.current;
    usageConfirmationResolverRef.current = null;
    setUsageConfirmation(null);
    resolve?.(accepted);
  };

  const executeStreamTurn = async (params: {
    promptText: string;
    attachmentsToSend: ChatAttachmentRecord[];
    priorMessages: ChatMessageRecord[];
    clearComposer?: boolean;
  }) => {
    const { promptText, attachmentsToSend, priorMessages } = params;
    const trimmed = promptText.trim();
    if (!trimmed || sending) return;

    // Auto/Multi may use connected limited-free providers only after this turn's
    // explicit approval. Manual and Compare ask for the exact selected models.
    const explicitModelIds =
      mode === 'manual'
        ? [selectedModels[0] || 'gemini-helium']
        : mode === 'compare'
          ? selectedModels.slice(0, 3)
          : [];
    const explicitlySelectedUsageModels = explicitModelIds
      .map((id) => AI_MODELS.find((model) => model.id === id))
      .filter((model): model is AiModelEntry => requiresProviderUsageConfirmation(model));
    const connectedQuotaModels = mode === 'auto' || mode === 'multi'
      ? AI_MODELS.filter((model) =>
          model.supportsTextChat &&
          model.apiProviderId &&
          model.pricing !== 'completely_free' &&
          model.pricing !== 'paid_only' &&
          !model.autoRunAllowed &&
          (model.availability === 'operational' || model.availability === 'beta') &&
          providers.some((provider) => provider.id === model.apiProviderId && provider.connected),
        ).filter((model, index, all) => all.findIndex((candidate) => candidate.apiProviderId === model.apiProviderId) === index)
      : [];
    const providerUsageModels = explicitlySelectedUsageModels.length > 0
      ? explicitlySelectedUsageModels
      : connectedQuotaModels;
    let confirmProviderUsage = false;
    if (providerUsageModels.length > 0) {
      const accepted = await requestProviderUsageConfirmation(providerUsageModels);
      if (!accepted) return;
      confirmProviderUsage = true;
    }

    // Keep the draft and pending files intact until any one-turn billing consent is accepted.
    if (params.clearComposer) {
      setInput('');
      setPendingAttachments([]);
    }

    setError(null);
    setSending(true);
    setStreamingStatus('Connecting to Central AI Brain…');
    isNearBottomRef.current = true;

    const tmpUserId = `tmp-u-${Date.now()}`;
    const tmpAiId = `tmp-a-${Date.now()}`;
    const nowIso = new Date().toISOString();

    const optimisticUser: ChatMessageRecord = {
      id: tmpUserId,
      role: 'user',
      content: trimmed,
      mode,
      attachments: attachmentsToSend,
      createdAt: nowIso,
    };
    const optimisticAi: ChatMessageRecord = {
      id: tmpAiId,
      role: 'assistant',
      content: '',
      mode,
      createdAt: nowIso,
    };

    setMessages([...priorMessages, optimisticUser, optimisticAi]);
    setStreamingMsgId(tmpAiId);

    const history = priorMessages.slice(-8).map((m) => ({
      role: m.role,
      content: m.content,
    }));
    const controller = new AbortController();
    abortControllerRef.current = controller;

    let streamAcc = '';
    let streamedPlan: OrchestrationPlan | null = null;
    let completed = false;

    try {
      await streamOrchestrateApi(
        {
          prompt: trimmed,
          mode,
          selectedModelIds:
            mode === 'manual' ? [selectedModels[0] || 'gemini-helium'] : selectedModels,
          confirmProviderUsage,
          conversationId,
          attachmentIds: attachmentsToSend.map((a) => a.id),
          guestTokens: Object.keys(guestTokens).length > 0 ? guestTokens : undefined,
          history: user && conversationId ? undefined : history,
        },
        {
          onStatus: (statusMsg) => setStreamingStatus(statusMsg),
          onPlan: (plan) => {
            streamedPlan = plan;
            setMessages((prev) =>
              prev.map((m) => (m.id === tmpAiId ? { ...m, orchestrationPlan: plan } : m)),
            );
          },
          onDelta: (chunk) => {
            streamAcc += chunk;
            setMessages((prev) =>
              prev.map((m) => (m.id === tmpAiId ? { ...m, content: streamAcc } : m)),
            );
          },
          onDone: (payload) => {
            completed = true;
            if (payload.conversationId) {
              setConversationId(payload.conversationId);
              if (user) {
                fetchConversations()
                  .then(setConversations)
                  .catch(() => {});
              }
            }
            if (payload.userMessage.attachments && payload.userMessage.attachments.length > 0) {
              setConversationAttachments((prev) => {
                const seen = new Set(prev.map((a) => a.id));
                const added = payload.userMessage.attachments!.filter((a) => !seen.has(a.id));
                return [...prev, ...added];
              });
            }
            setMessages((prev) =>
              prev.map((m) => {
                if (m.id === tmpUserId) return payload.userMessage;
                if (m.id === tmpAiId) return payload.assistantMessage;
                return m;
              }),
            );
            const usedIds =
              payload.assistantMessage.orchestrationPlan?.steps
                .map((s) => s.executedModelId)
                .filter(Boolean) ?? [];
            if (usedIds.length > 0) onUsedModels(usedIds);
          },
          onError: (errMsg) => {
            setError(errMsg);
          },
        },
        controller.signal,
      );

      if (!completed && streamAcc) {
        setMessages((prev) =>
          prev.map((m) =>
            m.id === tmpAiId
              ? { ...m, content: streamAcc, orchestrationPlan: streamedPlan }
              : m,
          ),
        );
      }
    } catch (err) {
      if ((err as Error).name === 'AbortError') {
        // User stopped generation — preserve whatever streamed so far
        if (!streamAcc) {
          setMessages((prev) => prev.filter((m) => m.id !== tmpAiId));
        }
      } else {
        setMessages((prev) => prev.filter((m) => m.id !== tmpAiId));
        setError(err instanceof Error ? err.message : 'Request failed. Please try again.');
      }
    } finally {
      abortControllerRef.current = null;
      setSending(false);
      setStreamingMsgId(null);
      setStreamingStatus(null);
    }
  };

  const sendComposer = async (promptOverride?: string) => {
    const text = (promptOverride ?? input).trim();
    if (!text || sending || uploadingFiles) return;
    const toSend = [...pendingAttachments];
    await executeStreamTurn({
      promptText: text,
      attachmentsToSend: toSend,
      priorMessages: messages,
      clearComposer: true,
    });
  };

  const handleEditResend = async (target: ChatMessageRecord, newContent: string) => {
    if (sending) return;
    const idx = messages.findIndex((m) => m.id === target.id);
    if (idx === -1) return;
    const prior = messages.slice(0, idx);
    if (user && conversationId && /^[0-9a-f-]{36}$/i.test(target.id)) {
      try {
        await truncateConversationApi(conversationId, target.id, true);
      } catch (err) {
        setError(err instanceof Error ? err.message : 'Could not update conversation.');
        return;
      }
    }
    await executeStreamTurn({
      promptText: newContent,
      attachmentsToSend: target.attachments ?? [],
      priorMessages: prior,
    });
  };

  const handleRegenerate = async (assistantMsg: ChatMessageRecord) => {
    if (sending) return;
    const idx = messages.findIndex((m) => m.id === assistantMsg.id);
    if (idx <= 0) return;
    const userMsg = messages[idx - 1];
    if (!userMsg || userMsg.role !== 'user') return;
    const prior = messages.slice(0, idx - 1);
    if (user && conversationId && /^[0-9a-f-]{36}$/i.test(userMsg.id)) {
      try {
        await truncateConversationApi(conversationId, userMsg.id, true);
      } catch (err) {
        setError(err instanceof Error ? err.message : 'Could not regenerate response.');
        return;
      }
    }
    await executeStreamTurn({
      promptText: userMsg.content,
      attachmentsToSend: userMsg.attachments ?? [],
      priorMessages: prior,
    });
  };

  // Auto-fire pending prompt launched from Dashboard hero
  useEffect(() => {
    if (pendingPrompt) {
      const p = pendingPrompt;
      onConsumePendingPrompt();
      void sendComposer(p);
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [pendingPrompt]);

  const handleSubmit = (e: FormEvent) => {
    e.preventDefault();
    void sendComposer();
  };

  // Drag & Drop handlers
  const handleDragEnter = (e: DragEvent) => {
    e.preventDefault();
    dragCounterRef.current += 1;
    if (e.dataTransfer.items && e.dataTransfer.items.length > 0) {
      setIsDragging(true);
    }
  };
  const handleDragLeave = (e: DragEvent) => {
    e.preventDefault();
    dragCounterRef.current = Math.max(0, dragCounterRef.current - 1);
    if (dragCounterRef.current === 0) setIsDragging(false);
  };
  const handleDragOver = (e: DragEvent) => {
    e.preventDefault();
  };
  const handleDrop = (e: DragEvent) => {
    e.preventDefault();
    dragCounterRef.current = 0;
    setIsDragging(false);
    const dropped = Array.from(e.dataTransfer.files);
    if (dropped.length > 0) {
      void handleUploadFiles(dropped);
    }
  };

  // Clipboard image paste handler
  const handlePaste = (e: ClipboardEvent<HTMLTextAreaElement>) => {
    const items = Array.from(e.clipboardData.items);
    const imageFiles: File[] = [];
    for (const item of items) {
      if (item.kind === 'file' && item.type.startsWith('image/')) {
        const f = item.getAsFile();
        if (f) {
          const ext = f.type === 'image/png' ? 'png' : f.type === 'image/webp' ? 'webp' : 'jpg';
          const named = new File([f], `pasted-image-${Date.now()}.${ext}`, { type: f.type });
          imageFiles.push(named);
        }
      }
    }
    if (imageFiles.length > 0) {
      e.preventDefault();
      void handleUploadFiles(imageFiles);
    }
  };

  const activeModeMeta = MODE_OPTIONS.find((m) => m.id === mode) ?? MODE_OPTIONS[0];

  const historyRailContent = (
    <div className="flex flex-col h-full">
      <div className="p-3.5 border-b border-[#EAE6F3] dark:border-[#1E192C] space-y-2.5">
        <div className="flex items-center justify-between">
          <span className="text-[13px] font-semibold text-[#14111D] dark:text-white">
            History
          </span>
          <button
            type="button"
            onClick={handleNewConversation}
            className="inline-flex items-center gap-1 text-[12px] font-medium text-violet-700 dark:text-violet-400 hover:underline"
          >
            <Plus size={13} />
            <span>New</span>
          </button>
        </div>

        {user && (
          <div className="relative">
            <Search
              size={13}
              className="absolute left-2.5 top-1/2 -translate-y-1/2 text-[#7A7290] pointer-events-none"
            />
            <input
              type="text"
              value={historySearch}
              onChange={(e) => setHistorySearch(e.target.value)}
              placeholder="Search chats…"
              className="w-full pl-8 pr-2.5 py-1.5 rounded-lg border border-[#E1DCEB] dark:border-[#241E33] bg-[#FFFFFF] dark:bg-[#120F1B] text-[12px] text-[#14111D] dark:text-white placeholder-[#827A98] focus:outline-none focus:border-violet-500"
            />
          </div>
        )}
      </div>

      <div className="flex-1 overflow-y-auto p-2 space-y-1">
        {!user ? (
          <div className="p-3 text-[12px] leading-relaxed text-[#665F7A] dark:text-[#9088A8] space-y-2">
            <p>Sign in with Google to persist conversations and uploaded files in PostgreSQL.</p>
            <button
              type="button"
              onClick={onSignIn}
              className="text-violet-700 dark:text-violet-400 font-medium hover:underline"
            >
              Sign in now
            </button>
          </div>
        ) : historyLoading ? (
          <div className="p-3 text-[12px] text-[#6D6682] dark:text-[#8E86A6]">Loading…</div>
        ) : filteredConversations.length === 0 ? (
          <div className="p-3 text-[12px] text-[#6D6682] dark:text-[#8E86A6]">
            {historySearch.trim()
              ? 'No matching conversations.'
              : 'Your saved conversations will appear here after your first message.'}
          </div>
        ) : (
          filteredConversations.map((conv) => (
            <div
              key={conv.id}
              className={`group flex items-center gap-1.5 px-2.5 py-2 rounded-lg transition-colors ${
                conversationId === conv.id
                  ? 'bg-violet-600/12 dark:bg-violet-500/15 text-violet-900 dark:text-white'
                  : 'text-[#4E4762] dark:text-[#A9A2BE] hover:bg-[#F2EFF8] dark:hover:bg-[#171324]'
              }`}
            >
              <button
                type="button"
                onClick={() => void handleOpenConversation(conv.id)}
                className="flex-1 min-w-0 text-left"
              >
                <div className="text-[13px] font-medium truncate">{conv.title}</div>
                <div className="text-[11px] text-[#7A7290] dark:text-[#7E7696] flex items-center gap-1.5">
                  <span className="capitalize">{conv.mode}</span>
                  {conv.attachmentCount && conv.attachmentCount > 0 ? (
                    <>
                      <span aria-hidden="true">·</span>
                      <span className="inline-flex items-center gap-0.5 tabular-nums">
                        <Paperclip size={10} />
                        {conv.attachmentCount}
                      </span>
                    </>
                  ) : null}
                </div>
              </button>
              <button
                type="button"
                onClick={() => void handleDeleteConversation(conv.id)}
                aria-label="Delete conversation"
                className="opacity-0 group-hover:opacity-100 focus:opacity-100 p-1 rounded text-[#7A7290] hover:text-rose-600 dark:hover:text-rose-400 transition-opacity"
              >
                <Trash2 size={13} />
              </button>
            </div>
          ))
        )}
      </div>
    </div>
  );

  return (
    <div
      className="relative flex h-[calc(100vh-4rem)] overflow-hidden"
      onDragEnter={handleDragEnter}
      onDragLeave={handleDragLeave}
      onDragOver={handleDragOver}
      onDrop={handleDrop}
    >
      {/* Hidden file inputs */}
      <input
        ref={fileInputRef}
        type="file"
        multiple
        accept={ACCEPTED_FILES}
        className="hidden"
        onChange={(e) => {
          const picked = Array.from(e.target.files ?? []);
          e.target.value = '';
          if (picked.length > 0) void handleUploadFiles(picked);
        }}
      />
      <input
        ref={imageInputRef}
        type="file"
        multiple
        accept={ACCEPTED_IMAGES}
        className="hidden"
        onChange={(e) => {
          const picked = Array.from(e.target.files ?? []);
          e.target.value = '';
          if (picked.length > 0) void handleUploadFiles(picked);
        }}
      />

      {/* Full-workspace drag-and-drop overlay */}
      {isDragging && (
        <div className="pointer-events-none absolute inset-0 z-40 flex items-center justify-center bg-violet-950/70 backdrop-blur-xs border-2 border-dashed border-violet-400 m-3 rounded-2xl">
          <div className="text-center space-y-2 text-white">
            <Upload size={34} className="mx-auto text-violet-300" />
            <div className="text-[17px] font-semibold">Drop files to attach & analyze</div>
            <div className="text-[13px] text-violet-200/90">
              PDF, DOCX, TXT, MD, CSV, XLSX, Images, Code, Audio, Video (up to 20 MB each)
            </div>
          </div>
        </div>
      )}

      {/* Desktop history rail */}
      <div className="hidden xl:block w-[256px] shrink-0 border-r border-[#E1DCEB] dark:border-[#1B1628] bg-[#FAF9FC] dark:bg-[#0B0911]">
        {historyRailContent}
      </div>

      {/* Mobile/tablet history overlay */}
      {showHistoryDrawer && (
        <div className="xl:hidden fixed inset-0 z-50 flex">
          <div
            className="fixed inset-0 bg-black/60"
            onClick={() => setShowHistoryDrawer(false)}
            aria-hidden="true"
          />
          <div className="relative z-10 w-[280px] max-w-[85vw] h-full bg-[#FFFFFF] dark:bg-[#0B0911] border-r border-[#E1DCEB] dark:border-[#231E30]">
            {historyRailContent}
          </div>
        </div>
      )}

      {/* Main chat column */}
      <div className="flex-1 flex flex-col min-w-0 relative">
        {/* Top toolbar */}
        <div className="px-4 lg:px-8 py-2.5 border-b border-[#E1DCEB] dark:border-[#1B1628] bg-[#FFFFFF] dark:bg-[#0C0A12] space-y-2 shrink-0">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div className="flex items-center gap-1 p-1 rounded-lg bg-[#F1EEF8] dark:bg-[#151220] overflow-x-auto max-w-full">
              {MODE_OPTIONS.map((opt) => {
                const Icon = opt.icon;
                const active = mode === opt.id;
                return (
                  <button
                    key={opt.id}
                    type="button"
                    onClick={() => {
                      setMode(opt.id);
                      if (opt.id === 'manual' && selectedModels.length > 1) {
                        setSelectedModels([selectedModels[0]]);
                      }
                      if (opt.id === 'compare' && selectedModels.length < 2) {
                        setSelectedModels(['gemini-helium', 'gemini-3.5-flash-lite']);
                      }
                    }}
                    className={`inline-flex items-center gap-1.5 px-3 py-1.5 rounded-md text-[13px] font-medium transition-colors whitespace-nowrap shrink-0 ${
                      active
                        ? 'bg-[#FFFFFF] dark:bg-violet-600 text-[#14111D] dark:text-white shadow-xs'
                        : 'text-[#5A536F] dark:text-[#9D95B4] hover:text-[#14111D] dark:hover:text-white'
                    }`}
                  >
                    <Icon size={14} />
                    <span>{opt.label}</span>
                  </button>
                );
              })}
            </div>

            <div className="flex items-center gap-2">
              {messages.length > 0 && (
                clearingConfirm ? (
                  <div className="flex items-center gap-1.5 text-[12px]">
                    <span className="text-[#5B5470] dark:text-[#9D95B4]">Clear chat?</span>
                    <button
                      type="button"
                      onClick={() => void handleClearConversation()}
                      className="px-2.5 py-1 rounded-md bg-rose-600 hover:bg-rose-500 text-white font-medium"
                    >
                      Yes
                    </button>
                    <button
                      type="button"
                      onClick={() => setClearingConfirm(false)}
                      className="px-2 py-1 rounded-md text-[#6D6682] hover:text-[#14111D] dark:hover:text-white"
                    >
                      Cancel
                    </button>
                  </div>
                ) : (
                  <button
                    type="button"
                    onClick={() => setClearingConfirm(true)}
                    className="inline-flex items-center gap-1.5 px-2.5 py-1.5 rounded-md text-[12px] font-medium text-[#6D6682] dark:text-[#9A92B2] hover:bg-[#F2EFF8] dark:hover:bg-[#171324] hover:text-rose-600 dark:hover:text-rose-400 transition-colors whitespace-nowrap"
                  >
                    <Eraser size={13} />
                    <span className="hidden sm:inline">Clear</span>
                  </button>
                )
              )}

              <button
                type="button"
                onClick={() => setShowHistoryDrawer(true)}
                className="xl:hidden inline-flex items-center gap-1.5 px-2.5 py-1.5 rounded-md text-[12px] font-medium text-[#524B65] dark:text-[#A9A2BE] hover:bg-[#F2EFF8] dark:hover:bg-[#171324] whitespace-nowrap shrink-0"
              >
                <History size={14} />
                <span>History</span>
              </button>
            </div>
          </div>

          {/* Model selector for Manual / Compare modes */}
          {(mode === 'manual' || mode === 'compare') && (
            <div className="flex flex-wrap items-center gap-1.5 pt-0.5 text-[12px]">
              <span className="text-[#6D6682] dark:text-[#8E86A6] mr-1">
                {mode === 'manual' ? 'Model:' : 'Compare (2–3):'}
              </span>
              {textModels.map((m) => {
                const isSelected = selectedModels.includes(m.id);
                const isConnected = Boolean(
                  m.apiProviderId && connectedProviderIds.has(m.apiProviderId),
                );
                return (
                  <button
                    key={m.id}
                    type="button"
                    onClick={() => handleToggleCompareModel(m.id)}
                    className={`px-2.5 py-1 rounded-md border transition-colors whitespace-nowrap ${
                      isSelected
                        ? 'bg-violet-600/12 border-violet-500 text-violet-800 dark:text-violet-200 font-medium'
                        : 'border-[#E1DCEB] dark:border-[#241E33] text-[#554E6B] dark:text-[#9A92B2] hover:border-violet-400/60'
                    }`}
                  >
                    {m.name}
                    {!isConnected ? ' (Key)' : ''}
                  </button>
                );
              })}
            </div>
          )}

          {/* Active conversation files strip */}
          {conversationAttachments.length > 0 && (
            <div className="flex items-center gap-2 overflow-x-auto pt-0.5 pb-0.5 text-[11px]">
              <span className="text-[#6D6682] dark:text-[#8E86A6] whitespace-nowrap shrink-0">
                Session files:
              </span>
              {conversationAttachments.map((att) => {
                const Icon = getAttachmentIcon(att.fileKind);
                return (
                  <button
                    key={att.id}
                    type="button"
                    onClick={() => setInspectedAttachment(att)}
                    className="inline-flex items-center gap-1.5 px-2.5 py-1 rounded-md border border-[#E1DCEB] dark:border-[#241E33] bg-[#FAF9FC] dark:bg-[#13101D] text-[#3B344E] dark:text-[#D1CAE2] hover:border-violet-500/60 whitespace-nowrap shrink-0 transition-colors"
                  >
                    <Icon size={11} className="text-violet-600 dark:text-violet-400" />
                    <span className="max-w-[140px] truncate">{att.originalName}</span>
                  </button>
                );
              })}
            </div>
          )}
        </div>

        {/* Message stream */}
        <div
          ref={scrollContainerRef}
          onScroll={handleScroll}
          className="flex-1 overflow-y-auto px-4 lg:px-8 py-6 scroll-smooth"
        >
          <div className="max-w-4xl mx-auto space-y-6 pb-4">
            {messages.length === 0 && !sending && (
              <div className="py-12 sm:py-16 text-center space-y-4">
                <h2 className="text-[26px] font-semibold tracking-tight text-[#14111D] dark:text-white">
                  What should we build or analyze?
                </h2>
                <p className="text-[15px] text-[#5B5470] dark:text-[#9D95B4] max-w-xl mx-auto">
                  {activeModeMeta.desc} Drop PDFs, spreadsheets, code, images, audio, or video right into the workspace.
                </p>
                <div className="pt-4 grid grid-cols-1 sm:grid-cols-2 gap-3 max-w-2xl mx-auto text-left">
                  {[
                    'Create a marketing strategy for my clothing brand.',
                    'Write a TypeScript rate limiter with tests and explain edge cases.',
                    'Compare Python Pandas vs DuckDB for analyzing 10GB CSV files.',
                    'Explain quantum entanglement clearly with a real-world analogy.',
                  ].map((promptSample) => (
                    <button
                      key={promptSample}
                      type="button"
                      onClick={() => void sendComposer(promptSample)}
                      className="p-4 rounded-xl border border-[#E1DCEB] dark:border-[#201A2F] bg-[#FFFFFF] dark:bg-[#0E0C14] hover:border-violet-500/50 text-[13px] text-[#352F47] dark:text-[#CBC4DE] transition-colors"
                    >
                      {promptSample}
                    </button>
                  ))}
                </div>
              </div>
            )}

            {messages.map((msg) => (
              <ChatMessageItem
                key={msg.id}
                message={msg}
                isStreaming={streamingMsgId === msg.id}
                streamingStatus={streamingMsgId === msg.id ? streamingStatus : null}
                canEditOrRegenerate={!sending}
                onInspectAttachment={setInspectedAttachment}
                onEditResend={handleEditResend}
                onRegenerate={handleRegenerate}
                onOpenSettings={onOpenSettings}
                onOpenVideoStudio={onOpenVideoStudio}
              />
            ))}

            {error && (
              <div
                role="alert"
                className="flex items-start justify-between gap-3 p-4 rounded-xl border border-rose-500/30 bg-rose-500/8 text-rose-800 dark:text-rose-200 text-[13px]"
              >
                <div className="flex items-start gap-2.5">
                  <AlertCircle size={16} className="shrink-0 mt-0.5 text-rose-600 dark:text-rose-400" />
                  <span>{error}</span>
                </div>
                <button
                  type="button"
                  onClick={() => setError(null)}
                  aria-label="Dismiss error"
                  className="text-rose-600/80 hover:text-rose-500"
                >
                  <X size={15} />
                </button>
              </div>
            )}

            <div ref={messagesEndRef} />
          </div>
        </div>

        {/* Manual scroll override button */}
        {showJumpToBottom && (
          <button
            type="button"
            onClick={() => {
              isNearBottomRef.current = true;
              scrollToBottom(true);
              setShowJumpToBottom(false);
            }}
            aria-label="Jump to latest message"
            className="absolute right-6 bottom-36 z-20 inline-flex items-center gap-1.5 px-3 py-1.5 rounded-full border border-[#DCD6E8] dark:border-[#2F2745] bg-[#FFFFFF] dark:bg-[#141020] shadow-lg text-[12px] font-medium text-[#14111D] dark:text-white hover:border-violet-500 transition-colors"
          >
            <ArrowDown size={13} />
            <span>Latest</span>
          </button>
        )}

        {/* Composer */}
        <div className="px-4 lg:px-8 pt-2 pb-4 border-t border-[#E1DCEB] dark:border-[#1B1628] bg-[#FFFFFF] dark:bg-[#0C0A12] shrink-0">
          <form onSubmit={handleSubmit} className="max-w-4xl mx-auto space-y-2">
            {/* Pending attachment previews */}
            {(pendingAttachments.length > 0 || uploadingFiles) && (
              <div className="flex flex-wrap items-center gap-2 pb-1">
                {pendingAttachments.map((att) => {
                  const Icon = getAttachmentIcon(att.fileKind);
                  return (
                    <div
                      key={att.id}
                      className={`group flex items-center gap-2 pl-2 pr-1.5 py-1.5 rounded-xl border max-w-[260px] ${
                        att.status === 'failed'
                          ? 'border-rose-500/40 bg-rose-500/10'
                          : 'border-[#DCD6E8] dark:border-[#2A233D] bg-[#FAF9FC] dark:bg-[#141020]'
                      }`}
                    >
                      <button
                        type="button"
                        onClick={() => setInspectedAttachment(att)}
                        className="flex items-center gap-2 min-w-0 text-left"
                      >
                        {att.fileKind === 'image' && att.previewUrl ? (
                          <img
                            src={att.previewUrl}
                            alt={att.originalName}
                            className="w-9 h-9 rounded-lg object-cover shrink-0 bg-black/20"
                          />
                        ) : (
                          <div className="w-9 h-9 rounded-lg bg-violet-600/12 dark:bg-violet-500/15 flex items-center justify-center shrink-0">
                            <Icon size={16} className="text-violet-700 dark:text-violet-300" />
                          </div>
                        )}
                        <div className="min-w-0">
                          <div className="text-[12px] font-medium text-[#14111D] dark:text-white truncate">
                            {att.originalName}
                          </div>
                          <div className="text-[10px] font-mono text-[#6D6682] dark:text-[#8E86A6] tabular-nums truncate">
                            {att.status === 'failed'
                              ? att.errorMessage || 'Failed'
                              : `${formatBytes(att.sizeBytes)} · ${att.extractionSummary || 'Ready'}`}
                          </div>
                        </div>
                      </button>
                      <button
                        type="button"
                        onClick={() => void handleRemovePendingAttachment(att)}
                        aria-label={`Remove ${att.originalName}`}
                        className="p-1 rounded-md text-[#7A7290] hover:text-rose-600 dark:hover:text-rose-400 shrink-0"
                      >
                        <X size={13} />
                      </button>
                    </div>
                  );
                })}
                {uploadingFiles && (
                  <div className="inline-flex items-center gap-2 px-3 py-2 rounded-xl border border-violet-500/30 bg-violet-600/8 text-[12px] text-violet-700 dark:text-violet-300">
                    <Loader2 size={14} className="animate-spin" />
                    <span>Validating & processing files…</span>
                  </div>
                )}
              </div>
            )}

            <div className="rounded-2xl border border-[#D9D3E6] dark:border-[#2A233D] bg-[#FAF9FC] dark:bg-[#120F1B] focus-within:border-violet-500 transition-colors p-2">
              <textarea
                ref={textareaRef}
                rows={1}
                value={input}
                onChange={(e) => setInput(e.target.value)}
                onPaste={handlePaste}
                onKeyDown={(e) => {
                  if (e.key === 'Enter' && !e.shiftKey) {
                    e.preventDefault();
                    void sendComposer();
                  }
                }}
                placeholder={
                  pendingAttachments.length > 0
                    ? 'Ask a question about your attached files…'
                    : `Message ALL AI (${activeModeMeta.label} mode) — Shift+Enter for newline, paste images or drop files…`
                }
                className="w-full resize-none max-h-[200px] bg-transparent px-3 py-2 text-[15px] leading-relaxed text-[#14111D] dark:text-white placeholder-[#827A98] focus:outline-none"
              />

              <div className="flex items-center justify-between gap-2 pt-1 px-1">
                <div className="flex items-center gap-1">
                  <button
                    type="button"
                    disabled={uploadingFiles || sending}
                    onClick={() => fileInputRef.current?.click()}
                    title="Attach file (PDF, DOCX, TXT, MD, CSV, XLSX, Code, Audio, Video)"
                    className="inline-flex items-center gap-1.5 px-2.5 py-1.5 rounded-lg text-[12px] font-medium text-[#5A536F] dark:text-[#A9A2BE] hover:bg-[#EFEBF7] dark:hover:bg-[#1D182C] hover:text-[#14111D] dark:hover:text-white disabled:opacity-40 transition-colors"
                  >
                    <Paperclip size={15} />
                    <span className="hidden sm:inline">File</span>
                  </button>
                  <button
                    type="button"
                    disabled={uploadingFiles || sending}
                    onClick={() => imageInputRef.current?.click()}
                    title="Attach image (PNG, JPG, JPEG, WEBP)"
                    className="inline-flex items-center gap-1.5 px-2.5 py-1.5 rounded-lg text-[12px] font-medium text-[#5A536F] dark:text-[#A9A2BE] hover:bg-[#EFEBF7] dark:hover:bg-[#1D182C] hover:text-[#14111D] dark:hover:text-white disabled:opacity-40 transition-colors"
                  >
                    <ImageIcon size={15} />
                    <span className="hidden sm:inline">Image</span>
                  </button>
                  <span className="hidden md:inline text-[11px] text-[#8E86A4] pl-1.5">
                    {activeModeMeta.label} · 5 files max · 20 MB/file · 50 MB total
                  </span>
                </div>

                <div className="flex items-center gap-2">
                  {sending ? (
                    <button
                      type="button"
                      onClick={handleStopGeneration}
                      aria-label="Stop generation"
                      className="inline-flex items-center gap-1.5 px-3.5 h-9 rounded-lg bg-[#2A233D] hover:bg-[#3A3054] text-white text-[13px] font-medium transition-colors"
                    >
                      <Square size={12} className="fill-current" />
                      <span>Stop</span>
                    </button>
                  ) : (
                    <button
                      type="submit"
                      disabled={uploadingFiles || !input.trim()}
                      aria-label="Send message"
                      className="w-9 h-9 rounded-lg bg-violet-600 hover:bg-violet-500 disabled:opacity-35 disabled:cursor-not-allowed text-white flex items-center justify-center shrink-0 transition-colors"
                    >
                      <ArrowUp size={17} />
                    </button>
                  )}
                </div>
              </div>
            </div>

            {!user && (
              <p className="text-[11px] text-[#6D6682] dark:text-[#847C9B] text-center">
                Guest session supports live streaming and temporary uploads (auto-deleted after 1 hr).{' '}
                <button
                  type="button"
                  onClick={onSignIn}
                  className="text-violet-700 dark:text-violet-400 hover:underline font-medium"
                >
                  Sign in with Google
                </button>{' '}
                to persist conversations and files in PostgreSQL.
              </p>
            )}
          </form>
        </div>
      </div>

      {usageConfirmation && (
        <div
          className="fixed inset-0 z-[100] flex items-center justify-center p-4 bg-[#090711]/75 backdrop-blur-sm"
          onMouseDown={(event) => {
            if (event.target === event.currentTarget) finishProviderUsageConfirmation(false);
          }}
        >
          <section
            role="dialog"
            aria-modal="true"
            aria-labelledby="provider-usage-confirmation-title"
            aria-describedby="provider-usage-confirmation-description"
            onKeyDown={(event) => {
              if (event.key === 'Escape') {
                event.preventDefault();
                finishProviderUsageConfirmation(false);
                return;
              }
              if (event.key !== 'Tab') return;
              const buttons = event.currentTarget.querySelectorAll<HTMLButtonElement>('button:not([disabled])');
              const first = buttons[0];
              const last = buttons[buttons.length - 1];
              if (event.shiftKey && document.activeElement === first) {
                event.preventDefault();
                last?.focus();
              } else if (!event.shiftKey && document.activeElement === last) {
                event.preventDefault();
                first?.focus();
              }
            }}
            className="w-full max-w-md rounded-2xl border border-[#DCD6E8] dark:border-[#352B4A] bg-white dark:bg-[#13101D] shadow-2xl p-5 sm:p-6"
          >
            <div className="flex items-start gap-3">
              <div className="w-10 h-10 rounded-xl flex items-center justify-center bg-amber-500/12 text-amber-700 dark:text-amber-300 shrink-0">
                <AlertCircle size={20} />
              </div>
              <div className="min-w-0 flex-1">
                <h2 id="provider-usage-confirmation-title" className="text-[17px] font-semibold text-[#171322] dark:text-white">
                  Confirm external model usage
                </h2>
                <p id="provider-usage-confirmation-description" className="mt-1.5 text-[13px] leading-relaxed text-[#5E5773] dark:text-[#B3ABC8]">
                  These selected models have limited-free or paid API usage. This request may consume provider quota or incur charges depending on your plan and balance.
                </p>
              </div>
              <button
                type="button"
                onClick={() => finishProviderUsageConfirmation(false)}
                aria-label="Close confirmation"
                className="p-1 rounded-md text-[#827A98] hover:text-[#171322] dark:hover:text-white"
              >
                <X size={17} />
              </button>
            </div>

            <div className="mt-4 rounded-xl border border-[#E5E0EE] dark:border-[#30283F] bg-[#FAF9FC] dark:bg-[#0E0C14] p-3">
              <div className="text-[11px] uppercase tracking-wide font-semibold text-[#827A98] dark:text-[#978FAE]">
                Models in this request
              </div>
              <ul className="mt-2 space-y-1.5">
                {usageConfirmation.models.map((model) => (
                  <li key={model.id} className="flex items-start gap-2.5 text-[13px] text-[#342D44] dark:text-[#DED8EC]">
                    <span className="w-1.5 h-1.5 rounded-full bg-violet-500 shrink-0 mt-1.5" />
                    <span className="min-w-0">
                      <strong className="block font-semibold">{model.name}</strong>
                      <span className="block text-[11px] text-[#817992] dark:text-[#9B93B0]">{model.vendor}</span>
                      <span className="block mt-1 text-[11px] leading-relaxed text-[#6D6682] dark:text-[#A59DB8]">
                        {model.freeTierLimits || (model.pricing === 'paid_only'
                          ? 'This model requires paid API usage.'
                          : 'Free-tier limits and charges depend on your provider account.')}
                      </span>
                    </span>
                  </li>
                ))}
              </ul>
            </div>

            <p className="mt-3 text-[11px] leading-relaxed text-[#827A98] dark:text-[#938BAA]">
              Approval applies to this turn only. No standing billing authorization is saved.
            </p>

            <div className="mt-5 flex flex-col-reverse sm:flex-row sm:justify-end gap-2">
              <button
                type="button"
                autoFocus
                onClick={() => finishProviderUsageConfirmation(false)}
                className="px-4 py-2.5 rounded-lg border border-[#DCD6E8] dark:border-[#342C46] text-[13px] font-medium text-[#504963] dark:text-[#C5BED7] hover:bg-[#F7F5FA] dark:hover:bg-[#211B2E] transition-colors"
              >
                Cancel this turn
              </button>
              <button
                type="button"
                onClick={() => finishProviderUsageConfirmation(true)}
                className="px-4 py-2.5 rounded-lg bg-violet-600 hover:bg-violet-500 text-[13px] font-semibold text-white transition-colors"
              >
                Approve once and continue
              </button>
            </div>
          </section>
        </div>
      )}

      <AttachmentModal
        attachment={inspectedAttachment}
        onClose={() => setInspectedAttachment(null)}
        onDelete={handleDeleteStoredAttachment}
      />
    </div>
  );
}
