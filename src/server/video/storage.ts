import crypto from 'node:crypto';
import fs from 'node:fs/promises';
import path from 'node:path';
import { isIP } from 'node:net';

const STORAGE_DIR = path.resolve('/tmp', 'all-ai-videos');
const MAX_VIDEO_BYTES = 100 * 1024 * 1024; // 100 MB cap

let signingKey: Buffer | null = null;
function getMediaSigningKey(): Buffer {
  const configured = process.env['API_KEY_ENCRYPTION_SECRET'];
  if (configured && configured.trim().length > 0) {
    const secret = configured.trim();
    if (secret.length < 32) {
      throw new Error('API_KEY_ENCRYPTION_SECRET must contain at least 32 characters.');
    }
    return crypto.createHash('sha256').update(`media:${secret}`, 'utf8').digest();
  }
  if (process.env['NODE_ENV'] === 'production') {
    throw new Error(
      'API_KEY_ENCRYPTION_SECRET is required in production to sign private video media URLs.',
    );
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
  await fs.mkdir(STORAGE_DIR, { recursive: true, mode: 0o700 });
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
  await fs.writeFile(targetPath, buffer, { mode: 0o600 });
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
    if (parsed.protocol !== 'https:' || parsed.username || parsed.password) return false;

    // Do not accept IP-literal URLs. This also rejects IPv6, mapped IPv4, and
    // alternative numeric IPv4 forms after URL normalization.
    const host = parsed.hostname.toLowerCase().replace(/\.$/, '');
    const ipHost = host.replace(/^\[/, '').replace(/\]$/, '');
    if (!host || isIP(ipHost) !== 0) return false;

    // Block local names and common private/metadata hostnames.
    if (
      host === 'localhost' ||
      host.endsWith('.localhost') ||
      host.endsWith('.local') ||
      host.endsWith('.internal') ||
      host === 'metadata.google.internal' ||
      host === 'metadata'
    ) {
      return false;
    }

    return true;
  } catch {
    return false;
  }
}

/**
 * Read an upstream response without buffering an unbounded body in memory.
 * Content-Length is only an early check; the streamed byte count is authoritative.
 */
export async function readResponseBufferLimited(
  response: Response,
  maxBytes: number,
  description: string,
): Promise<Buffer> {
  const declaredLength = Number(response.headers.get('content-length') || 0);
  if (Number.isFinite(declaredLength) && declaredLength > maxBytes) {
    throw new Error(`${description} exceeds the ${Math.ceil(maxBytes / (1024 * 1024))} MB limit.`);
  }
  if (!response.body) {
    throw new Error(`${description} response did not include a readable body.`);
  }

  const reader = response.body.getReader();
  const chunks: Buffer[] = [];
  let totalBytes = 0;

  try {
    while (true) {
      const { done, value } = await reader.read();
      if (done) break;
      totalBytes += value.byteLength;
      if (totalBytes > maxBytes) {
        await reader.cancel().catch(() => {});
        throw new Error(`${description} exceeds the ${Math.ceil(maxBytes / (1024 * 1024))} MB limit.`);
      }
      chunks.push(Buffer.from(value));
    }
  } finally {
    reader.releaseLock();
  }

  if (totalBytes === 0) {
    throw new Error(`${description} response was empty.`);
  }

  return Buffer.concat(chunks, totalBytes);
}
