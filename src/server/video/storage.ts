import crypto from 'node:crypto';
import fs from 'node:fs/promises';
import path from 'node:path';

const STORAGE_DIR = path.resolve('/tmp', 'all-ai-videos');
const MAX_VIDEO_BYTES = 100 * 1024 * 1024; // 100 MB cap

let signingKey: Buffer | null = null;
function getMediaSigningKey(): Buffer {
  const configured = process.env['API_KEY_ENCRYPTION_SECRET'];
  if (configured && configured.trim().length > 0) {
    return crypto.createHash('sha256').update(`media:${configured.trim()}`).digest();
  }
  if (!signingKey) {
    signingKey = crypto.randomBytes(32);
  }
  return signingKey;
}

export function createSignedMediaToken(jobId: string, userId: number, ttlSeconds = 3600): string {
  const exp = Math.floor(Date.now() / 1000) + ttlSeconds;
  const payload = `${jobId}.${userId}.${exp}`;
  const sig = crypto.createHmac('sha256', getMediaSigningKey()).update(payload).digest('base64url');
  return `${exp}.${sig}`;
}

export function verifySignedMediaToken(jobId: string, userId: number, token: string): boolean {
  const parts = token.split('.');
  if (parts.length !== 2) return false;
  const [expStr, sig] = parts;
  const exp = Number(expStr);
  if (!Number.isFinite(exp) || exp < Math.floor(Date.now() / 1000)) return false;

  const payload = `${jobId}.${userId}.${exp}`;
  const expected = crypto.createHmac('sha256', getMediaSigningKey()).update(payload).digest('base64url');
  const sigBuf = Buffer.from(sig);
  const expBuf = Buffer.from(expected);
  if (sigBuf.length !== expBuf.length) return false;
  return crypto.timingSafeEqual(sigBuf, expBuf);
}

async function ensureStorageDir(): Promise<void> {
  await fs.mkdir(STORAGE_DIR, { recursive: true });
}

export function resolveSafeVideoPath(filename: string): string {
  const safeBase = path.basename(filename);
  if (!/^[a-zA-Z0-9._-]+\.mp4$/.test(safeBase)) {
    throw new Error('Invalid video filename.');
  }
  const resolved = path.resolve(STORAGE_DIR, safeBase);
  if (!resolved.startsWith(STORAGE_DIR + path.sep)) {
    throw new Error('Access outside video storage directory is forbidden.');
  }
  return resolved;
}

export async function saveVideoBuffer(jobId: string, buffer: Buffer): Promise<string> {
  if (buffer.byteLength === 0) {
    throw new Error('Received empty video buffer from provider.');
  }
  if (buffer.byteLength > MAX_VIDEO_BYTES) {
    throw new Error('Generated video exceeds 100 MB temporary storage limit.');
  }
  await ensureStorageDir();
  const safeId = jobId.replace(/[^a-zA-Z0-9-]/g, '');
  const filename = `${safeId}.mp4`;
  const targetPath = resolveSafeVideoPath(filename);
  await fs.writeFile(targetPath, buffer);
  return filename;
}

export async function deleteLocalVideo(filename: string | null): Promise<void> {
  if (!filename) return;
  try {
    const targetPath = resolveSafeVideoPath(filename);
    await fs.unlink(targetPath);
  } catch {
    // ignore missing file
  }
}

export function isSafeRemoteVideoUrl(urlStr: string): boolean {
  try {
    const parsed = new URL(urlStr);
    if (parsed.protocol !== 'https:') return false;
    const host = parsed.hostname.toLowerCase();
    // Block loopback / private / metadata addresses
    if (
      host === 'localhost' ||
      host === '127.0.0.1' ||
      host === '0.0.0.0' ||
      host === '169.254.169.254' ||
      host.startsWith('10.') ||
      host.startsWith('192.168.') ||
      /^172\.(1[6-9]|2\d|3[0-1])\./.test(host) ||
      host.endsWith('.local') ||
      host.endsWith('.internal')
    ) {
      return false;
    }
    return true;
  } catch {
    return false;
  }
}
