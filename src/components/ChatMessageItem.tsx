import {
  Check,
  ChevronDown,
  ChevronUp,
  Copy,
  Download,
  Film,
  KeyRound,
  Loader2,
  Pencil,
  RefreshCw,
  X,
} from 'lucide-react';
import { useEffect, useState } from 'react';
import { BrandMark } from './BrandMark.tsx';
import { DelegationTrace } from './DelegationTrace.tsx';
import { MarkdownOutput } from './MarkdownOutput.tsx';
import { formatBytes, getAttachmentIcon } from './AttachmentModal.tsx';
import { pollVideoJobApi } from '../lib/api.ts';
import type {
  ChatAttachmentRecord,
  ChatMessageRecord,
  ModelOutputItem,
} from '../types/ecosystem.ts';
import type { VideoJobRecord } from '../types/video.ts';

function formatMessageTime(iso: string): string {
  try {
    return new Date(iso).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' });
  } catch {
    return '';
  }
}

function buildDownloadUrl(videoUrl: string): string {
  if (videoUrl.startsWith('/api/video/media/')) {
    return `${videoUrl}${videoUrl.includes('?') ? '&' : '?'}download=1`;
  }
  return videoUrl;
}

function ChatVideoJobCard({
  initialJob,
  onOpenVideoStudio,
}: {
  initialJob: VideoJobRecord;
  onOpenVideoStudio?: () => void;
}) {
  const [job, setJob] = useState<VideoJobRecord>(initialJob);
  const [pollError, setPollError] = useState<string | null>(null);

  useEffect(() => {
    setJob(initialJob);
    setPollError(null);
  }, [initialJob.id, initialJob.status, initialJob.videoUrl]);

  useEffect(() => {
    if (job.status !== 'queued' && job.status !== 'processing') return;
    let cancelled = false;
    const timer = window.setInterval(async () => {
      try {
        const updated = await pollVideoJobApi(job.id);
        if (!cancelled) {
          setJob(updated);
          setPollError(null);
        }
      } catch (err) {
        if (!cancelled) {
          setPollError(err instanceof Error ? err.message : 'Status check failed.');
        }
      }
    }, 4000);
    return () => {
      cancelled = true;
      window.clearInterval(timer);
    };
  }, [job.id, job.status]);

  const isActive = job.status === 'queued' || job.status === 'processing';
  const statusLabel =
    job.status === 'queued'
      ? 'Queued'
      : job.status === 'processing'
        ? 'Rendering'
        : job.status === 'succeeded'
          ? 'Ready'
          : 'Failed';
  const statusClass =
    job.status === 'succeeded'
      ? 'text-emerald-700 dark:text-emerald-400'
      : job.status === 'failed'
        ? 'text-rose-700 dark:text-rose-400'
        : 'text-violet-700 dark:text-violet-400';

  return (
    <div className="rounded-xl border border-[#E1DCEB] dark:border-[#231E30] bg-[#FFFFFF] dark:bg-[#0E0C14] overflow-hidden">
      <div className="px-4 py-3 border-b border-[#EAE6F3] dark:border-[#1E192C] flex flex-wrap items-center justify-between gap-2">
        <div className="flex items-center gap-2 min-w-0">
          {isActive ? (
            <Loader2 size={15} className="animate-spin text-violet-600 dark:text-violet-400 shrink-0" />
          ) : (
            <Film size={15} className="text-violet-600 dark:text-violet-400 shrink-0" />
          )}
          <div className="min-w-0 flex flex-wrap items-center gap-x-2 gap-y-0.5 text-[13px]">
            <span className="font-semibold text-[#14111D] dark:text-white truncate">
              {job.modelName}
            </span>
            <span className="text-[#8E86A4]" aria-hidden="true">·</span>
            <span className="font-mono text-[12px] text-[#6D6682] dark:text-[#8E86A6] tabular-nums">
              {job.providerId} · {job.aspectRatio} · {job.durationSec}s
              {job.isStitched && job.clipCount ? ` (${job.clipCount} clips)` : ''} · {job.resolution}
              {job.costLabel ? ` · ${job.costLabel}` : ''}
            </span>
          </div>
        </div>
        <span className={`text-[12px] font-medium whitespace-nowrap ${statusClass}`}>
          {statusLabel}
        </span>
      </div>

      <div className="p-4 space-y-3">
        {isActive && (
          <p className="text-[13px] text-[#5B5470] dark:text-[#9D95B4] tabular-nums">
            {job.isStitched && job.clipCount
              ? `Rendering ${job.completedClips ?? 0} of ${job.clipCount} clips on ${job.providerId}, then stitching into one continuous ${job.durationSec}s MP4 via ffmpeg.`
              : `Video job is running on ${job.providerId}. Checking status every 4 seconds — the playable MP4 will appear here once rendering finishes.`}
          </p>
        )}

        {job.status === 'succeeded' && job.videoUrl && (
          <div className="space-y-3">
            <video
              src={job.videoUrl}
              controls
              playsInline
              className="w-full max-h-[420px] rounded-lg bg-black"
            />
            <div className="flex flex-wrap items-center gap-3">
              <a
                href={buildDownloadUrl(job.videoUrl)}
                download={`all-ai-${job.id}.mp4`}
                className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-lg bg-violet-600 hover:bg-violet-500 text-white text-[13px] font-medium transition-colors"
              >
                <Download size={14} />
                <span>Download MP4</span>
              </a>
              {onOpenVideoStudio && (
                <button
                  type="button"
                  onClick={onOpenVideoStudio}
                  className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-lg border border-[#DCD6E8] dark:border-[#2A233D] text-[13px] font-medium text-[#2A243A] dark:text-[#DDD7EC] hover:border-violet-500/60 transition-colors"
                >
                  <Film size={14} />
                  <span>Open Video Studio</span>
                </button>
              )}
            </div>
          </div>
        )}

        {job.status === 'failed' && (
          <p className="text-[13px] text-rose-700 dark:text-rose-300">
            {job.errorMessage || 'The video provider could not complete this job.'}
          </p>
        )}

        {pollError && (
          <p className="text-[12px] text-amber-700 dark:text-amber-300">
            Status refresh warning: {pollError}
          </p>
        )}
      </div>
    </div>
  );
}

interface ChatMessageItemProps {
  message: ChatMessageRecord;
  isStreaming?: boolean;
  streamingStatus?: string | null;
  canEditOrRegenerate: boolean;
  onInspectAttachment: (attachment: ChatAttachmentRecord) => void;
  onEditResend?: (message: ChatMessageRecord, newContent: string) => void;
  onRegenerate?: (message: ChatMessageRecord) => void;
  onOpenSettings: () => void;
  onOpenVideoStudio?: () => void;
}

export function ChatMessageItem({
  message,
  isStreaming,
  streamingStatus,
  canEditOrRegenerate,
  onInspectAttachment,
  onEditResend,
  onRegenerate,
  onOpenSettings,
  onOpenVideoStudio,
}: ChatMessageItemProps) {
  const [copied, setCopied] = useState(false);
  const [isEditing, setIsEditing] = useState(false);
  const [draft, setDraft] = useState(message.content);
  const [expandedOutputs, setExpandedOutputs] = useState(false);

  const handleCopy = async () => {
    try {
      await navigator.clipboard.writeText(message.content);
      setCopied(true);
      window.setTimeout(() => setCopied(false), 1800);
    } catch {
      // clipboard unavailable
    }
  };

  const renderCompareGrid = (outputs: ModelOutputItem[]) => (
    <div
      className={`grid gap-4 mt-3 ${
        outputs.length === 3 ? 'grid-cols-1 xl:grid-cols-3' : 'grid-cols-1 lg:grid-cols-2'
      }`}
    >
      {outputs.map((out) => (
        <div
          key={out.stepId}
          className="rounded-xl border border-[#E1DCEB] dark:border-[#231E30] bg-[#FFFFFF] dark:bg-[#0E0C14] p-5 flex flex-col"
        >
          <div className="pb-3 mb-3 border-b border-[#EAE6F3] dark:border-[#1E192C] flex items-baseline justify-between gap-2">
            <div className="min-w-0">
              <div className="text-[14px] font-semibold text-[#14111D] dark:text-white truncate">
                {out.modelName}
              </div>
              <div className="text-[11px] font-mono text-[#6D6682] dark:text-[#8E86A6] tabular-nums">
                {out.providerId}
                {out.latencyMs > 0 ? ` · ${(out.latencyMs / 1000).toFixed(2)}s` : ''}
                {out.outputTokensEst > 0 ? ` · ~${out.outputTokensEst} tok` : ''}
              </div>
            </div>
            <span
              className={`text-[11px] font-medium whitespace-nowrap ${
                out.status === 'ok'
                  ? 'text-emerald-700 dark:text-emerald-400'
                  : out.status === 'unconfigured'
                    ? 'text-amber-700 dark:text-amber-400'
                    : 'text-rose-700 dark:text-rose-400'
              }`}
            >
              {out.status === 'ok'
                ? 'Live'
                : out.status === 'unconfigured'
                  ? 'Unconfigured'
                  : 'Error'}
            </span>
          </div>
          {out.status === 'ok' ? (
            <MarkdownOutput content={out.content} />
          ) : (
            <div className="text-[13px] text-[#5E5773] dark:text-[#9D95B4] space-y-2">
              <p>{out.errorMessage || out.content}</p>
              {out.status === 'unconfigured' && (
                <button
                  type="button"
                  onClick={onOpenSettings}
                  className="text-violet-700 dark:text-violet-400 font-medium hover:underline"
                >
                  Open Settings to connect key
                </button>
              )}
            </div>
          )}
        </div>
      ))}
    </div>
  );

  // ---- USER MESSAGE ----
  if (message.role === 'user') {
    const attachments = message.attachments ?? [];

    return (
      <div className="animate-msg-in group flex flex-col items-end gap-2">
        {attachments.length > 0 && (
          <div className="flex flex-wrap justify-end gap-2 max-w-[85%]">
            {attachments.map((att) => {
              const Icon = getAttachmentIcon(att.fileKind);
              return (
                <button
                  key={att.id}
                  type="button"
                  onClick={() => onInspectAttachment(att)}
                  className="flex items-center gap-2.5 p-2 pr-3 rounded-xl border border-[#DCD6E8] dark:border-[#2A233D] bg-[#FFFFFF] dark:bg-[#13101D] hover:border-violet-500/60 transition-colors text-left max-w-[260px]"
                >
                  {att.fileKind === 'image' && att.previewUrl ? (
                    <img
                      src={att.previewUrl}
                      alt={att.originalName}
                      className="w-10 h-10 rounded-lg object-cover shrink-0 bg-black/20"
                    />
                  ) : (
                    <div className="w-10 h-10 rounded-lg bg-violet-600/12 dark:bg-violet-500/15 flex items-center justify-center shrink-0">
                      <Icon size={17} className="text-violet-700 dark:text-violet-300" />
                    </div>
                  )}
                  <div className="min-w-0">
                    <div className="text-[12px] font-medium text-[#14111D] dark:text-white truncate">
                      {att.originalName}
                    </div>
                    <div className="text-[11px] font-mono text-[#6D6682] dark:text-[#8E86A6] tabular-nums">
                      .{att.extension} · {formatBytes(att.sizeBytes)}
                    </div>
                  </div>
                </button>
              );
            })}
          </div>
        )}

        {isEditing ? (
          <div className="w-full max-w-[85%] rounded-2xl border border-violet-500 bg-[#FFFFFF] dark:bg-[#120F1C] p-3.5 space-y-2.5">
            <textarea
              value={draft}
              onChange={(e) => setDraft(e.target.value)}
              onKeyDown={(e) => {
                if (e.key === 'Escape') {
                  setIsEditing(false);
                  setDraft(message.content);
                } else if (e.key === 'Enter' && !e.shiftKey) {
                  e.preventDefault();
                  const next = draft.trim();
                  if (next && onEditResend) {
                    setIsEditing(false);
                    onEditResend(message, next);
                  }
                }
              }}
              rows={3}
              autoFocus
              className="w-full resize-y bg-transparent text-[15px] text-[#14111D] dark:text-white focus:outline-none"
            />
            <div className="flex items-center justify-end gap-2">
              <button
                type="button"
                onClick={() => {
                  setIsEditing(false);
                  setDraft(message.content);
                }}
                className="inline-flex items-center gap-1 px-3 py-1.5 rounded-lg text-[12px] font-medium text-[#5B5470] dark:text-[#A9A2BE] hover:bg-[#F2EFF8] dark:hover:bg-[#1B1628]"
              >
                <X size={13} />
                <span>Cancel</span>
              </button>
              <button
                type="button"
                disabled={!draft.trim()}
                onClick={() => {
                  const next = draft.trim();
                  if (next && onEditResend) {
                    setIsEditing(false);
                    onEditResend(message, next);
                  }
                }}
                className="px-3 py-1.5 rounded-lg bg-violet-600 hover:bg-violet-500 disabled:opacity-40 text-white text-[12px] font-medium"
              >
                Save & Resend
              </button>
            </div>
          </div>
        ) : (
          <div className="max-w-[85%] rounded-2xl rounded-tr-sm px-5 py-3.5 bg-violet-600 text-white text-[15px] leading-relaxed whitespace-pre-wrap break-words shadow-xs">
            {message.content}
          </div>
        )}

        <div className="flex items-center gap-2 pr-1 text-[11px] text-[#7A7290] dark:text-[#7E7696] tabular-nums">
          <span>{formatMessageTime(message.createdAt)}</span>
          {!isEditing && (
            <div className="flex items-center gap-1 opacity-0 group-hover:opacity-100 focus-within:opacity-100 transition-opacity">
              <button
                type="button"
                onClick={handleCopy}
                title="Copy message"
                className="p-1 rounded hover:text-[#14111D] dark:hover:text-white transition-colors"
              >
                {copied ? <Check size={12} className="text-emerald-500" /> : <Copy size={12} />}
              </button>
              {canEditOrRegenerate && onEditResend && (
                <button
                  type="button"
                  onClick={() => {
                    setDraft(message.content);
                    setIsEditing(true);
                  }}
                  title="Edit and resend"
                  className="p-1 rounded hover:text-[#14111D] dark:hover:text-white transition-colors"
                >
                  <Pencil size={12} />
                </button>
              )}
            </div>
          )}
        </div>
      </div>
    );
  }

  // ---- ASSISTANT MESSAGE ----
  const isCompare =
    message.mode === 'compare' && message.modelOutputs && message.modelOutputs.length > 0;
  const isMulti = !isCompare && message.modelOutputs && message.modelOutputs.length > 1;
  const primaryModelName =
    message.orchestrationPlan?.steps[0]?.executedModelName || 'ALL AI Brain';

  return (
    <div className="animate-msg-in group flex items-start gap-3.5">
      <div className="w-8 h-8 rounded-lg bg-[#161224] dark:bg-[#181326] border border-[#2C2442] flex items-center justify-center shrink-0 mt-0.5">
        <BrandMark size={18} />
      </div>

      <div className="flex-1 min-w-0 space-y-2.5">
        {/* Header meta */}
        <div className="flex flex-wrap items-center gap-x-2 gap-y-0.5 text-[12px]">
          <span className="font-semibold text-[#14111D] dark:text-white">
            {isCompare ? 'Side-by-Side Comparison' : primaryModelName}
          </span>
          <span className="text-[#8E86A4]" aria-hidden="true">·</span>
          <span className="text-[#7A7290] dark:text-[#7E7696] tabular-nums">
            {isStreaming ? streamingStatus || 'Generating…' : formatMessageTime(message.createdAt)}
          </span>
        </div>

        {message.orchestrationPlan && <DelegationTrace plan={message.orchestrationPlan} />}

        {isCompare ? (
          <>
            <p className="text-[14px] text-[#5B5470] dark:text-[#A69EC0]">{message.content}</p>
            {renderCompareGrid(message.modelOutputs!)}
          </>
        ) : (
          <div className="rounded-2xl rounded-tl-sm border border-[#E1DCEB] dark:border-[#1E192B] bg-[#FFFFFF] dark:bg-[#0E0C14] px-5 py-4 sm:px-6 sm:py-5">
            {message.content ? (
              <MarkdownOutput content={message.content} streaming={isStreaming} />
            ) : isStreaming ? (
              <div className="flex items-center gap-2.5 text-[14px] text-[#6D6682] dark:text-[#9D95B4]">
                <Loader2 size={15} className="animate-spin text-violet-600 dark:text-violet-400" />
                <span>{streamingStatus || 'Thinking…'}</span>
              </div>
            ) : null}
          </div>
        )}

        {message.videoJob && (
          <ChatVideoJobCard
            initialJob={message.videoJob}
            onOpenVideoStudio={onOpenVideoStudio}
          />
        )}

        {message.orchestrationPlan?.actionLinks &&
          message.orchestrationPlan.actionLinks.length > 0 && (
            <div className="flex flex-wrap items-center gap-2.5 pt-0.5">
              {message.orchestrationPlan.actionLinks.map((link) => {
                const isVideo = link.target === 'video';
                return (
                  <button
                    key={`${message.id}-${link.target}-${link.label}`}
                    type="button"
                    onClick={() => {
                      if (isVideo && onOpenVideoStudio) onOpenVideoStudio();
                      else if (!isVideo) onOpenSettings();
                    }}
                    className={`inline-flex items-center gap-1.5 px-3.5 py-2 rounded-lg text-[13px] font-medium transition-colors ${
                      isVideo
                        ? 'bg-violet-600 hover:bg-violet-500 text-white'
                        : 'border border-[#DCD6E8] dark:border-[#2A233D] bg-[#FFFFFF] dark:bg-[#110E19] text-[#2A243A] dark:text-[#DDD7EC] hover:border-violet-500/60'
                    }`}
                  >
                    {isVideo ? <Film size={14} /> : <KeyRound size={14} />}
                    <span>{link.label}</span>
                  </button>
                );
              })}
            </div>
          )}

        {isMulti && (
          <div>
            <button
              type="button"
              onClick={() => setExpandedOutputs((v) => !v)}
              className="inline-flex items-center gap-1.5 text-[12px] font-medium text-violet-700 dark:text-violet-400 hover:underline"
            >
              {expandedOutputs ? <ChevronUp size={13} /> : <ChevronDown size={13} />}
              <span>
                {expandedOutputs
                  ? 'Hide individual specialist outputs'
                  : `Inspect ${message.modelOutputs!.length} specialist outputs`}
              </span>
            </button>
            {expandedOutputs && (
              <div className="mt-2.5 space-y-3">
                {message.modelOutputs!.map((out) => (
                  <div
                    key={out.stepId}
                    className="rounded-xl border border-[#E5E0F0] dark:border-[#201A2E] bg-[#FAF9FC] dark:bg-[#110E19] p-4"
                  >
                    <div className="flex flex-wrap items-baseline justify-between gap-2 pb-2 mb-2 border-b border-[#EAE6F3] dark:border-[#1E192C]">
                      <span className="text-[13px] font-semibold text-[#14111D] dark:text-white">
                        {out.role}
                      </span>
                      <span className="text-[11px] font-mono text-[#6D6682] dark:text-[#8E86A6] tabular-nums">
                        {out.modelName}
                        {out.latencyMs > 0 ? ` · ${(out.latencyMs / 1000).toFixed(2)}s` : ''}
                      </span>
                    </div>
                    <MarkdownOutput content={out.content} />
                  </div>
                ))}
              </div>
            )}
          </div>
        )}

        {/* Action bar */}
        {!isStreaming && message.content && (
          <div className="flex items-center gap-1 pt-0.5 text-[12px] text-[#7A7290] dark:text-[#8A82A2]">
            <button
              type="button"
              onClick={handleCopy}
              className="inline-flex items-center gap-1 px-2 py-1 rounded-md hover:bg-[#EFEBF7] dark:hover:bg-[#171323] hover:text-[#14111D] dark:hover:text-white transition-colors"
            >
              {copied ? <Check size={13} className="text-emerald-500" /> : <Copy size={13} />}
              <span>{copied ? 'Copied' : 'Copy'}</span>
            </button>
            {canEditOrRegenerate && onRegenerate && (
              <button
                type="button"
                onClick={() => onRegenerate(message)}
                className="inline-flex items-center gap-1 px-2 py-1 rounded-md hover:bg-[#EFEBF7] dark:hover:bg-[#171323] hover:text-[#14111D] dark:hover:text-white transition-colors"
              >
                <RefreshCw size={13} />
                <span>Regenerate</span>
              </button>
            )}
          </div>
        )}
      </div>
    </div>
  );
}
