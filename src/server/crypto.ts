import crypto from 'node:crypto';

let ephemeralDevelopmentKey: Buffer | null = null;

function getEncryptionKey(): Buffer {
  const configured = process.env['API_KEY_ENCRYPTION_SECRET']?.trim();

  if (configured) {
    if (configured.length < 32) {
      throw new Error(
        'API_KEY_ENCRYPTION_SECRET must contain at least 32 characters. Use a persistent random secret.',
      );
    }
    return crypto.createHash('sha256').update(configured, 'utf8').digest();
  }

  // Ephemeral encryption is acceptable only for local development. In production,
  // silently generating a new key would make previously stored provider keys unreadable
  // after a restart and could undermine the user's expectation of durable secret storage.
  if (process.env['NODE_ENV'] === 'production') {
    throw new Error(
      'API_KEY_ENCRYPTION_SECRET is required in production. Configure a persistent secret before saving provider API keys.',
    );
  }

  if (!ephemeralDevelopmentKey) {
    ephemeralDevelopmentKey = crypto.randomBytes(32);
    console.warn(
      'API_KEY_ENCRYPTION_SECRET is not set. Using an ephemeral development-only key; saved provider keys will not survive server restarts.',
    );
  }

  return ephemeralDevelopmentKey;
}

export function encryptSecret(plaintext: string): string {
  const key = getEncryptionKey();
  const iv = crypto.randomBytes(12);
  const cipher = crypto.createCipheriv('aes-256-gcm', key, iv);
  const encrypted = Buffer.concat([cipher.update(plaintext, 'utf8'), cipher.final()]);
  const authTag = cipher.getAuthTag();
  return `${iv.toString('base64')}:${authTag.toString('base64')}:${encrypted.toString('base64')}`;
}

export function decryptSecret(payload: string): string | null {
  // Resolve configuration before the malformed-payload catch. A missing production
  // key is an operator configuration error, not an ordinary invalid ciphertext.
  const key = getEncryptionKey();
  try {
    const parts = payload.split(':');
    if (parts.length !== 3) return null;
    const [ivB64, tagB64, dataB64] = parts;
    const iv = Buffer.from(ivB64, 'base64');
    const authTag = Buffer.from(tagB64, 'base64');
    const encrypted = Buffer.from(dataB64, 'base64');

    if (iv.length !== 12 || authTag.length !== 16 || encrypted.length === 0) {
      return null;
    }

    const decipher = crypto.createDecipheriv('aes-256-gcm', key, iv);
    decipher.setAuthTag(authTag);
    const decrypted = Buffer.concat([decipher.update(encrypted), decipher.final()]);
    return decrypted.toString('utf8');
  } catch {
    return null;
  }
}

export function maskSecretHint(secret: string): string {
  const trimmed = secret.trim();
  if (trimmed.length <= 4) return '••••';
  return `••••${trimmed.slice(-4)}`;
}
