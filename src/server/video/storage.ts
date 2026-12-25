import crypto from 'node:crypto';
import fs from 'node:fs/promises';
import path from 'node:path';
import { isIP } from 'node:net';
import { lookup } from 'node:dns/promises';

// Preserve the historical default path for existing deployments. Set VIDEO_STORAGE_DIR
// to a mounted persistent volume in production so generated files survive container replacement.
const STORAGE_DIR = path.resolve(
  process.env['VIDEO_STORAGE_DIR']?.trim() || path.resolve('/tmp', 'all-ai-videos'),
);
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

export async function ensureVideoStorageDirectory(): Promise<void> {
  await fs.mkdir(STORAGE_DIR, { recursive: true, mode: 0o700 });
  // mkdir's mode only applies to a newly created directory. Tighten existing
  // directories as well so upgrades do not retain an older world-readable mode.
  await fs.chmod(STORAGE_DIR, 0o700);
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
  await ensureVideoStorageDirectory();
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
    if (parsed.protocol !== 'https:' || parsed.username || parsed.password || parsed.port) return false;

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
 * Reject non-public IP ranges before using a URL as an outbound media source.
 * This is defense in depth for hostnames that resolve to loopback, private,
 * link-local, carrier-grade NAT, documentation, multicast or reserved ranges.
 */
export function isPublicIpAddress(address: string): boolean {
  const family = isIP(address);

  if (family === 4) {
    const octets = address.split('.').map(Number);
    if (octets.length !== 4 || octets.some((n) => !Number.isInteger(n) || n < 0 || n > 255)) {
      return false;
    }
    const [a, b, c] = octets;
    if (a === undefined || b === undefined || c === undefined) return false;

    if (
      a === 0 ||
      a === 10 ||
      a === 127 ||
      a >= 224 ||
      (a === 100 && b >= 64 && b <= 127) ||
      (a === 169 && b === 254) ||
      (a === 172 && b >= 16 && b <= 31) ||
      (a === 192 && b === 0 && c === 0) ||
      (a === 192 && b === 0 && c === 2) ||
      (a === 192 && b === 88 && c === 99) ||
      (a === 192 && b === 168) ||
      (a === 198 && (b === 18 || b === 19)) ||
      (a === 198 && b === 51 && c === 100) ||
      (a === 203 && b === 0 && c === 113)
    ) {
      return false;
    }
    return true;
  }

  if (family === 6) {
    const normalized = address.toLowerCase();
    if (normalized.startsWith('::ffff:')) {
      const mappedIpv4 = normalized.slice('::ffff:'.length);
      return isPublicIpAddress(mappedIpv4);
    }
    if (
      normalized === '::' ||
      normalized === '::1' ||
      normalized.startsWith('fc') ||
      normalized.startsWith('fd') ||
      /^fe[89ab]/.test(normalized) ||
      normalized.startsWith('ff') ||
      normalized.startsWith('2001:2:') || // benchmarking range
      normalized.startsWith('2001:3:') || // special-purpose protocol assignments
      normalized.startsWith('2001:db8:') || // documentation
      normalized.startsWith('2001:10:') || // ORCHID
      normalized.startsWith('2001:20:') || // ORCHIDv2
      normalized.startsWith('2002:') || // 6to4 transition addresses
      normalized.startsWith('3fff:')
    ) {
      return false;
    }

    // Global unicast allocations live in 2000::/3. Reject other special-purpose
    // IPv6 ranges rather than trying to enumerate every IANA reservation.
    const firstGroup = normalized.split(':')[0] ?? '';
    return firstGroup.startsWith('2') || firstGroup.startsWith('3');
  }

  return false;
}

/**
 * Resolve the host and reject the URL if any returned A/AAAA address is not public.
 * Call this before following redirects or passing a user-supplied source URL upstream.
 */
export async function isSafeRemoteVideoUrlResolved(urlStr: string): Promise<boolean> {
  if (!isSafeRemoteVideoUrl(urlStr)) return false;

  try {
    const rawHostname = new URL(urlStr).hostname;
    const hostname = rawHostname.startsWith('[')
      ? rawHostname.slice(1, -1)
      : rawHostname;
    const addresses = await lookup(hostname, { all: true, verbatim: true });
    return addresses.length > 0 && addresses.every((entry) => isPublicIpAddress(entry.address));
  } catch {
    return false;
  }
}

/**
 * Fetch a provider-generated video to our private storage. Every redirect is checked
 * independently (HTTPS + DNS-resolved public IPs) to avoid redirect-based SSRF.
 */
export async function downloadRemoteVideoBuffer(
  sourceUrl: string,
  allowedHosts: string[],
  maxBytes = MAX_VIDEO_BYTES,
): Promise<{ buffer: Buffer; contentType: string }> {
  let currentUrl = sourceUrl;

  for (let redirectCount = 0; redirectCount <= 5; redirectCount += 1) {
    const currentHost = new URL(currentUrl).hostname.toLowerCase();
    const hostAllowed = allowedHosts.some(
      (allowed) =>
        currentHost === allowed.toLowerCase() ||
        currentHost.endsWith(`.${allowed.toLowerCase()}`),
    );
    if (!hostAllowed) {
      throw new Error(`Provider video URL host is not on the ${allowedHosts.join(', ')} allowlist.`);
    }
    if (!(await isSafeRemoteVideoUrlResolved(currentUrl))) {
      throw new Error('Provider returned a video URL that is not a public HTTPS address.');
    }

    const response = await fetch(currentUrl, {
      method: 'GET',
      redirect: 'manual',
      headers: { Accept: 'video/*, application/octet-stream' },
      signal: AbortSignal.timeout(180_000),
    });

    if ([301, 302, 303, 307, 308].includes(response.status)) {
      const location = response.headers.get('location');
      await response.body?.cancel().catch(() => {});
      if (!location || redirectCount === 5) {
        throw new Error('Provider video download exceeded the allowed redirect chain.');
      }
      currentUrl = new URL(location, currentUrl).toString();
      continue;
    }

    if (!response.ok) {
      throw new Error(`Provider video download failed with HTTP ${response.status}.`);
    }

    const contentType = (response.headers.get('content-type') || '').toLowerCase();
    if (
      contentType &&
      !contentType.startsWith('video/') &&
      !contentType.includes('application/octet-stream') &&
      !contentType.includes('binary/octet-stream')
    ) {
      throw new Error(`Provider returned a non-video content type: ${contentType}.`);
    }

    const buffer = await readResponseBufferLimited(
      response,
      maxBytes,
      'Generated video',
    );
    return { buffer, contentType: contentType || 'video/mp4' };
  }

  throw new Error('Provider video download exceeded the allowed redirect chain.');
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
