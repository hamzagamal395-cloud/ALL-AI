import assert from 'node:assert/strict';
import test from 'node:test';
import { decryptSecret, encryptSecret, maskSecretHint } from './crypto.ts';

const ENV_KEYS = ['API_KEY_ENCRYPTION_SECRET', 'NODE_ENV'] as const;

function withEnvironment(
  values: Partial<Record<(typeof ENV_KEYS)[number], string | undefined>>,
  run: () => void,
): void {
  const previous = Object.fromEntries(
    ENV_KEYS.map((key) => [key, process.env[key]]),
  ) as Record<(typeof ENV_KEYS)[number], string | undefined>;

  try {
    for (const key of ENV_KEYS) {
      const value = values[key];
      if (value === undefined) delete process.env[key];
      else process.env[key] = value;
    }
    run();
  } finally {
    for (const key of ENV_KEYS) {
      const value = previous[key];
      if (value === undefined) delete process.env[key];
      else process.env[key] = value;
    }
  }
}

test('AES-256-GCM provider secrets round-trip with a persistent configured key', () => {
  withEnvironment({
    NODE_ENV: 'test',
    API_KEY_ENCRYPTION_SECRET: 'test-persistent-encryption-secret-32-chars-minimum',
  }, () => {
    const plaintext = 'provider-api-key-that-must-stay-private';
    const encrypted = encryptSecret(plaintext);

    assert.notEqual(encrypted, plaintext);
    assert.equal(decryptSecret(encrypted), plaintext);
    assert.equal(maskSecretHint(plaintext), '••••vate');
  });
});

test('tampered or malformed ciphertext is rejected without returning plaintext', () => {
  withEnvironment({
    NODE_ENV: 'test',
    API_KEY_ENCRYPTION_SECRET: 'test-persistent-encryption-secret-32-chars-minimum',
  }, () => {
    const encrypted = encryptSecret('provider-api-key-that-must-stay-private');
    const [iv, tag, data] = encrypted.split(':');
    const tamperedData = `${data?.startsWith('A') ? 'B' : 'A'}${data?.slice(1)}`;

    assert.equal(decryptSecret('not-a-valid-ciphertext'), null);
    assert.equal(decryptSecret(`${iv}:${tag}:${tamperedData}`), null);
  });
});

test('short configured encryption secrets fail closed', () => {
  withEnvironment({
    NODE_ENV: 'production',
    API_KEY_ENCRYPTION_SECRET: 'too-short',
  }, () => {
    assert.throws(() => encryptSecret('provider-key'), /at least 32 characters/);
    assert.throws(() => decryptSecret('malformed'), /at least 32 characters/);
  });
});

test('production refuses to encrypt or decrypt when the persistent secret is missing', () => {
  withEnvironment({
    NODE_ENV: 'production',
    API_KEY_ENCRYPTION_SECRET: undefined,
  }, () => {
    assert.throws(() => encryptSecret('provider-key'), /required in production/);
    assert.throws(() => decryptSecret('malformed'), /required in production/);
  });
});
