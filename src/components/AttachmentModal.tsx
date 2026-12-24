import {
  Download,
  FileCode2,
  FileSpreadsheet,
  FileText,
  Film,
  Image as ImageIcon,
  Music2,
  Trash2,
  X,
} from 'lucide-react';
import type { ChatAttachmentKind, ChatAttachmentRecord } from '../types/ecosystem.ts';

export function formatBytes(bytes: number): string {
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KB`;
  return `${(bytes / (1024 * 1024)).toFixed(2)} MB`;
}

export function getAttachmentIcon(kind: ChatAttachmentKind) {
  switch (kind) {
    case 'image':
      return ImageIcon;
    case 'spreadsheet':
      return FileSpreadsheet;
    case 'code':
      return FileCode2;
    case 'audio':
      return Music2;
    case 'video':
      return Film;
    default:
      return FileText;
  }
}

interface AttachmentModalProps {
  attachment: ChatAttachmentRecord | null;
  onClose: () => void;
  onDelete?: (attachment: ChatAttachmentRecord) => void;
}

export function AttachmentModal({ attachment, onClose, onDelete }: AttachmentModalProps) {
  if (!attachment) return null;
  const Icon = getAttachmentIcon(attachment.fileKind);

  return (
    <div
      className="fixed inset-0 z-50 flex items-center justify-center p-4 bg-black/75 backdrop-blur-xs"
      onClick={onClose}
      role="dialog"
      aria-modal="true"
      aria-label={attachment.originalName}
    >
      <div
        className="w-full max-w-2xl max-h-[88vh] flex flex-col rounded-2xl border border-[#2A233D] bg-[#FFFFFF] dark:bg-[#0F0C17] shadow-2xl overflow-hidden"
        onClick={(e) => e.stopPropagation()}
      >
        {/* Header */}
        <div className="px-5 py-4 border-b border-[#E5E0F0] dark:border-[#1F1A2E] flex items-start justify-between gap-3">
          <div className="flex items-start gap-3 min-w-0">
            <div className="w-10 h-10 rounded-xl bg-violet-600/12 dark:bg-violet-500/15 flex items-center justify-center shrink-0">
              <Icon size={18} className="text-violet-700 dark:text-violet-300" />
            </div>
            <div className="min-w-0">
              <h3 className="text-[15px] font-semibold text-[#14111D] dark:text-white truncate">
                {attachment.originalName}
              </h3>
              <p className="mt-0.5 text-[12px] font-mono text-[#6D6682] dark:text-[#8E86A6] tabular-nums">
                .{attachment.extension} · {formatBytes(attachment.sizeBytes)} · {attachment.mimeType}
              </p>
            </div>
          </div>
          <button
            type="button"
            onClick={onClose}
            aria-label="Close attachment details"
            className="p-1.5 rounded-lg text-[#6D6682] hover:text-[#14111D] dark:hover:text-white hover:bg-[#F2EFF8] dark:hover:bg-[#1A1527] transition-colors"
          >
            <X size={18} />
          </button>
        </div>

        {/* Body */}
        <div className="flex-1 overflow-y-auto p-5 space-y-4">
          {attachment.fileKind === 'image' && attachment.previewUrl && (
            <div className="rounded-xl overflow-hidden border border-[#E1DCEB] dark:border-[#241E33] bg-black/90 flex items-center justify-center">
              <img
                src={attachment.previewUrl}
                alt={attachment.originalName}
                className="max-h-[380px] w-auto object-contain"
              />
            </div>
          )}

          {attachment.fileKind === 'audio' && attachment.previewUrl && (
            <div className="rounded-xl border border-[#E1DCEB] dark:border-[#241E33] bg-[#FAF9FC] dark:bg-[#141020] p-4">
              <audio src={attachment.previewUrl} controls className="w-full" />
            </div>
          )}

          {attachment.fileKind === 'video' && attachment.previewUrl && (
            <div className="rounded-xl overflow-hidden border border-[#E1DCEB] dark:border-[#241E33] bg-black">
              <video
                src={attachment.previewUrl}
                controls
                playsInline
                className="w-full max-h-[360px]"
              />
            </div>
          )}

          <div className="grid grid-cols-1 sm:grid-cols-2 gap-3 text-[13px]">
            <div className="p-3.5 rounded-xl border border-[#E5E0F0] dark:border-[#221C32] bg-[#FAF9FC] dark:bg-[#13101D]">
              <div className="text-[11px] uppercase tracking-wider text-[#6D6682] dark:text-[#8E86A6]">
                Processing Status
              </div>
              <div className="mt-1 font-medium text-[#14111D] dark:text-white capitalize">
                {attachment.status}
                {attachment.processorModel ? ` · ${attachment.processorModel}` : ''}
              </div>
            </div>
            <div className="p-3.5 rounded-xl border border-[#E5E0F0] dark:border-[#221C32] bg-[#FAF9FC] dark:bg-[#13101D]">
              <div className="text-[11px] uppercase tracking-wider text-[#6D6682] dark:text-[#8E86A6]">
                Analysis Summary
              </div>
              <div className="mt-1 text-[#2A243A] dark:text-[#D9D3EA]">
                {attachment.extractionSummary || 'Uploaded'}
              </div>
            </div>
          </div>

          {attachment.errorMessage && (
            <div className="p-3.5 rounded-xl border border-rose-500/30 bg-rose-500/10 text-[13px] text-rose-700 dark:text-rose-200">
              {attachment.errorMessage}
            </div>
          )}

          {attachment.extractedTextPreview && (
            <div className="space-y-1.5">
              <div className="flex items-center justify-between text-[12px] text-[#6D6682] dark:text-[#8E86A6]">
                <span>
                  {attachment.fileKind === 'audio' ? 'Transcript Preview' : 'Extracted Content Preview'}
                </span>
                {attachment.extractedCharCount ? (
                  <span className="font-mono tabular-nums">
                    {attachment.extractedCharCount.toLocaleString()} chars total
                  </span>
                ) : null}
              </div>
              <pre className="p-3.5 rounded-xl border border-[#E1DCEB] dark:border-[#241E33] bg-[#F4F1FA] dark:bg-[#0B0912] text-[12px] font-mono text-[#231E30] dark:text-[#DCD6EC] max-h-60 overflow-auto whitespace-pre-wrap break-words">
                {attachment.extractedTextPreview}
              </pre>
            </div>
          )}
        </div>

        {/* Footer */}
        <div className="px-5 py-3.5 border-t border-[#E5E0F0] dark:border-[#1F1A2E] flex flex-wrap items-center justify-between gap-3">
          {onDelete ? (
            <button
              type="button"
              onClick={() => {
                onDelete(attachment);
                onClose();
              }}
              className="inline-flex items-center gap-1.5 text-[13px] font-medium text-rose-600 dark:text-rose-400 hover:underline"
            >
              <Trash2 size={14} />
              <span>Remove attachment</span>
            </button>
          ) : (
            <span />
          )}

          <div className="flex items-center gap-2.5">
            {attachment.downloadUrl && (
              <a
                href={attachment.downloadUrl}
                download={attachment.originalName}
                className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-lg bg-violet-600 hover:bg-violet-500 text-white text-[13px] font-medium transition-colors"
              >
                <Download size={14} />
                <span>Download</span>
              </a>
            )}
            <button
              type="button"
              onClick={onClose}
              className="px-3.5 py-2 rounded-lg border border-[#DCD6E8] dark:border-[#2A233D] text-[13px] font-medium text-[#2A243A] dark:text-[#DDD7EC] hover:border-violet-500/60 transition-colors"
            >
              Close
            </button>
          </div>
        </div>
      </div>
    </div>
  );
}
