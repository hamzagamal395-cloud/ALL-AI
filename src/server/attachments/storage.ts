import crypto from 'node:crypto';
import fs from 'node:fs/promises';
import path from 'node:path';
import type { ChatAttachmentKind, ChatAttachmentRecord, ChatAttachmentStatus } from '../../types/ecosystem.ts';

// Keep the historical default for existing deployments. Set ATTACHMENTS_STORAGE_DIR
// to a persistent mounted volume so user uploads survive container replacement.
export const UPLOADS_BASE_DIR = path.resolve(
  process.env['ATTACHMENTS_STORAGE_DIR']?.trim() || path.resolve('/tmp', 'all-ai-uploads'),
);
const TOKEN_TTL_MS = 24 * 60 * 60 * 1000; // 24 hours
const GUEST_TTL_MS = 60 * 60 * 1000; // 1 hour
const MAX_GUEST_ATTACHMENTS = 100;

let signingSecret: string | null = null;

function getAttachmentSigningSecret(): string {
  if (signingSecret) return signingSecret;

  const configured =
    process.env['ATTACHMENT_SIGNING_SECRET']?.trim() ||
    process.env['API_KEY_ENCRYPTION_SECRET']?.trim() ||
    process.env['ENCRYPTION_SECRET']?.trim();

  if (configured) {
    if (configured.length < 32) {
      throw new Error(
        'Attachment signing secrets must contain at least 32 characters.',
      );
    }
    signingSecret = crypto.createHash('sha256').update(`attachment:${configured}`, 'utf8').digest('hex');
    return signingSecret;
  }

  if (process.env['NODE_ENV'] === 'production') {
    throw new Error(
      'Set ATTACHMENT_SIGNING_SECRET or API_KEY_ENCRYPTION_SECRET in production to sign private attachment URLs.',
    );
  }

  signingSecret = crypto.randomBytes(32).toString('hex');
  return signingSecret;
}

export interface GuestAttachmentEntry {
  id: string;
  originalName: string;
  storageFilename: string;
  mimeType: string;
  fileKind: ChatAttachmentKind;
  extension: string;
  sizeBytes: number;
  status: ChatAttachmentStatus;
  extractedText: string | null;
  extractionSummary: string | null;
  processorModel: string | null;
  errorMessage: string | null;
  createdAt: Date;
  token: string;
}

const guestStore = new Map<string, GuestAttachmentEntry>();

export async function ensureUploadsDir(): Promise<void> {
  await fs.mkdir(UPLOADS_BASE_DIR, { recursive: true, mode: 0o700 });
  // Apply the restrictive mode even when this directory already existed.
  await fs.chmod(UPLOADS_BASE_DIR, 0o700);
}

export function resolveSafeUploadPath(storageFilename: string): string {
  const safeBase = path.basename(storageFilename);
  if (!safeBase || safeBase !== storageFilename || safeBase.includes('..')) {
    throw new Error('Invalid storage filename.');
  }
  const resolved = path.resolve(UPLOADS_BASE_DIR, safeBase);
  if (!resolved.startsWith(UPLOADS_BASE_DIR + path.sep)) {
    throw new Error('Access outside upload storage directory is forbidden.');
  }
  return resolved;
}

export async function saveUploadBuffer(safeExtension: string, buffer: Buffer): Promise<string> {
  await ensureUploadsDir();
  const cleanExt = safeExtension.replace(/[^a-z0-9]/gi, '').toLowerCase() || 'bin';
  const filename = `${crypto.randomUUID()}.${cleanExt}`;
  const fullPath = resolveSafeUploadPath(filename);
  await fs.writeFile(fullPath, buffer, { mode: 0o600 });
  return filename;
}

export async function readUploadBuffer(storageFilename: string): Promise<Buffer> {
  const fullPath = resolveSafeUploadPath(storageFilename);
  return fs.readFile(fullPath);
}

export async function deleteUploadFile(storageFilename: string | null | undefined): Promise<void> {
  if (!storageFilename) return;
  try {
    const fullPath = resolveSafeUploadPath(storageFilename);
    await fs.unlink(fullPath);
  } catch (error) {
    if ((error as NodeJS.ErrnoException)?.code !== 'ENOENT') {
      console.error('Failed to delete upload file:', error);
    }
  }
}

export function createAttachmentAccessToken(attachmentId: string, ownerKey: string): string {
  const exp = Date.now() + TOKEN_TTL_MS;
  const payload = `${attachmentId}:${ownerKey}:${exp}`;
  const sig = crypto.createHmac('sha256', getAttachmentSigningSecret()).update(payload).digest('base64url');
  return `${exp}.${sig}`;
}

export function verifyAttachmentAccessToken(
  attachmentId: string,
  ownerKey: string,
  token: string,
): boolean {
  const parts = token.split('.');
  if (parts.length !== 2) return false;
  const [expStr, sig] = parts;
  const exp = Number(expStr);
  if (!Number.isFinite(exp) || Date.now() > exp) return false;
  const payload = `${attachmentId}:${ownerKey}:${expStr}`;
  const expected = crypto.createHmac('sha256', getAttachmentSigningSecret()).update(payload).digest('base64url');
  const sigBuf = Buffer.from(sig);
  const expBuf = Buffer.from(expected);
  if (sigBuf.length !== expBuf.length) return false;
  return crypto.timingSafeEqual(sigBuf, expBuf);
}

export function buildAttachmentUrls(
  attachmentId: string,
  ownerKey: string,
  fileKind: ChatAttachmentKind,
): { previewUrl: string | null; downloadUrl: string } {
  const token = createAttachmentAccessToken(attachmentId, ownerKey);
  const base = `/api/attachments/${encodeURIComponent(attachmentId)}/file?t=${encodeURIComponent(token)}`;
  const supportsInlinePreview =
    fileKind === 'image' || fileKind === 'audio' || fileKind === 'video' || fileKind === 'document';
  return {
    previewUrl: supportsInlinePreview ? base : null,
    downloadUrl: `${base}&download=1`,
  };
}

export function serializeAttachmentRecord(row: {
  id: string;
  userId?: number;
  originalName: string;
  mimeType: string;
  fileKind: string;
  extension: string;
  sizeBytes: number;
  status: string;
  extractedText: string | null;
  extractionSummary: string | null;
  processorModel: string | null;
  errorMessage: string | null;
  createdAt: Date;
}, ownerKey: string): ChatAttachmentRecord {
  const kind = row.fileKind as ChatAttachmentKind;
  const urls = buildAttachmentUrls(row.id, ownerKey, kind);
  return {
    id: row.id,
    originalName: row.originalName,
    mimeType: row.mimeType,
    fileKind: kind,
    extension: row.extension,
    sizeBytes: row.sizeBytes,
    status: row.status as ChatAttachmentStatus,
    extractedTextPreview: row.extractedText ? row.extractedText.slice(0, 1200) : null,
    extractedCharCount: row.extractedText ? row.extractedText.length : 0,
    extractionSummary: row.extractionSummary,
    processorModel: row.processorModel,
    errorMessage: row.errorMessage,
    previewUrl: urls.previewUrl,
    downloadUrl: urls.downloadUrl,
    createdAt: row.createdAt.toISOString(),
  };
}

// Guest ephemeral storage (auto-cleaned after 1 hour)
export function pruneGuestAttachments(): void {
  const now = Date.now();
  for (const [id, entry] of guestStore.entries()) {
    if (now - entry.createdAt.getTime() > GUEST_TTL_MS) {
      guestStore.delete(id);
      void deleteUploadFile(entry.storageFilename);
    }
  }
  while (guestStore.size > MAX_GUEST_ATTACHMENTS) {
    const oldestKey = guestStore.keys().next().value;
    if (!oldestKey) break;
    const old = guestStore.get(oldestKey);
    guestStore.delete(oldestKey);
    if (old) void deleteUploadFile(old.storageFilename);
  }
}

export function saveGuestAttachment(entry: Omit<GuestAttachmentEntry, 'token'>): GuestAttachmentEntry {
  pruneGuestAttachments();
  const token = createAttachmentAccessToken(entry.id, `guest:${entry.id}`);
  const full: GuestAttachmentEntry = { ...entry, token };
  guestStore.set(entry.id, full);
  return full;
}

export function getGuestAttachment(id: string): GuestAttachmentEntry | null {
  pruneGuestAttachments();
  return guestStore.get(id) ?? null;
}

export async function deleteGuestAttachment(id: string): Promise<boolean> {
  const entry = guestStore.get(id);
  if (!entry) return false;
  guestStore.delete(id);
  await deleteUploadFile(entry.storageFilename);
  return true;
}

// Periodic cleanup every 15 minutes
setInterval(pruneGuestAttachments, 15 * 60 * 1000).unref();
