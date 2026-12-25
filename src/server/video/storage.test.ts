import assert from 'node:assert/strict';
import test from 'node:test';

// A stable test-only secret keeps tests independent from developer machine settings.
process.env['API_KEY_ENCRYPTION_SECRET'] ??=
  'test-only-api-key-encryption-secret-for-all-ai-video-storage';

const {
  createSignedMediaToken,
  downloadRemoteVideoBuffer,
  isPublicIpAddress,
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
    'https://cdn.example.com:8443/output.mp4',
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

test('recognizes public IPv4 and IPv6 addresses', () => {
  assert.equal(isPublicIpAddress('8.8.8.8'), true);
  assert.equal(isPublicIpAddress('1.1.1.1'), true);
  assert.equal(isPublicIpAddress('2606:4700:4700::1111'), true);
});

test('rejects private and special-purpose IPv4 and IPv6 addresses', () => {
  const blocked = [
    '0.0.0.0',
    '10.0.0.1',
    '100.64.0.1',
    '127.0.0.1',
    '169.254.169.254',
    '172.16.0.1',
    '192.0.2.1',
    '192.168.1.1',
    '198.18.0.1',
    '198.51.100.2',
    '203.0.113.9',
    '224.0.0.1',
    '::',
    '::1',
    'fc00::1',
    'fd12::1',
    'fe80::1',
    'ff02::1',
    '2001:2::1',
    '2001:3::1',
    '2001:db8::1',
    '2002:c000:0201::',
    '3fff:0::1',
    '::ffff:127.0.0.1',
  ];
  for (const address of blocked) {
    assert.equal(isPublicIpAddress(address), false, `Expected address to be rejected: ${address}`);
  }
});

test('does not fetch remote video URLs that target loopback or private IPs', async () => {
  const originalFetch = globalThis.fetch;
  let fetchCalled = false;
  globalThis.fetch = (async () => {
    fetchCalled = true;
    return new Response(new Uint8Array([1, 2, 3]), {
      headers: { 'content-type': 'video/mp4' },
    });
  }) as typeof fetch;

  try {
    await assert.rejects(
      downloadRemoteVideoBuffer('https://127.0.0.1/private.mp4', ['127.0.0.1']),
      /not a public HTTPS address/,
    );
    assert.equal(fetchCalled, false);
  } finally {
    globalThis.fetch = originalFetch;
  }
});

test('video archival rejects hosts outside the provider allowlist before network access', async () => {
  const originalFetch = globalThis.fetch;
  let fetchCalled = false;
  globalThis.fetch = (async () => {
    fetchCalled = true;
    return new Response(new Uint8Array([1, 2, 3]), {
      headers: { 'content-type': 'video/mp4' },
    });
  }) as typeof fetch;

  try {
    await assert.rejects(
      downloadRemoteVideoBuffer('https://cdn.example.com/output.mp4', ['replicate.delivery']),
      /not on the .* allowlist/,
    );
    assert.equal(fetchCalled, false);
  } finally {
    globalThis.fetch = originalFetch;
  }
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
