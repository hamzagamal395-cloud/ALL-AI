import assert from 'node:assert/strict';
import test from 'node:test';

// A stable test-only secret keeps tests independent from developer machine settings.
process.env['API_KEY_ENCRYPTION_SECRET'] ??=
  'test-only-api-key-encryption-secret-for-all-ai-video-storage';

const {
  createSignedMediaToken,
  isSafeRemoteVideoUrl,
  readResponseBufferLimited,
  verifySignedMediaToken,
} = await import('./storage.ts');

test('allows ordinary public HTTPS video URLs', () => {
  assert.equal(isSafeRemoteVideoUrl('https://cdn.example.com/render/output.mp4'), true);
});

test('rejects non-HTTPS, local, private, IP-literal, and credential-bearing URLs', () => {
  const blocked = [
    'http://cdn.example.com/output.mp4',
    'https://localhost/output.mp4',
    'https://worker.local/output.mp4',
    'https://127.0.0.1/output.mp4',
    'https://127.1/output.mp4',
    'https://10.0.0.8/output.mp4',
    'https://192.168.1.5/output.mp4',
    'https://[::1]/output.mp4',
    'https://user:password@cdn.example.com/output.mp4',
    'not-a-url',
  ];

  for (const url of blocked) {
    assert.equal(isSafeRemoteVideoUrl(url), false, `Expected URL to be rejected: ${url}`);
  }
});

test('signs media URLs for one specific user and job', () => {
  const token = createSignedMediaToken('job-123', 42, 60);

  assert.equal(verifySignedMediaToken('job-123', 42, token), true);
  assert.equal(verifySignedMediaToken('job-123', 43, token), false);
  assert.equal(verifySignedMediaToken('job-456', 42, token), false);
});

test('rejects expired media tokens', () => {
  const token = createSignedMediaToken('job-expired', 42, -1);
  assert.equal(verifySignedMediaToken('job-expired', 42, token), false);
});

test('reads a response within the configured byte limit', async () => {
  const response = new Response(new Uint8Array([1, 2, 3, 4]));
  const buffer = await readResponseBufferLimited(response, 4, 'Test video');

  assert.deepEqual([...buffer], [1, 2, 3, 4]);
});

test('rejects an oversized response even without Content-Length', async () => {
  const response = new Response(
    new ReadableStream<Uint8Array>({
      start(controller) {
        controller.enqueue(new Uint8Array([1, 2, 3]));
        controller.enqueue(new Uint8Array([4, 5, 6]));
        controller.close();
      },
    }),
  );

  await assert.rejects(
    readResponseBufferLimited(response, 5, 'Test video'),
    /exceeds the 1 MB limit/,
  );
});

test('rejects an oversized response from its declared Content-Length', async () => {
  const response = new Response(new Uint8Array([1, 2]), {
    headers: { 'content-length': '1024' },
  });

  await assert.rejects(
    readResponseBufferLimited(response, 8, 'Test video'),
    /exceeds the 1 MB limit/,
  );
});

test('rejects empty upstream video responses', async () => {
  const response = new Response(new Uint8Array());

  await assert.rejects(
    readResponseBufferLimited(response, 8, 'Test video'),
    /response was empty/,
  );
});
