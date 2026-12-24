import assert from 'node:assert/strict';
import test from 'node:test';
import type { NextFunction, Response } from 'express';
import type { AuthRequest } from './auth.ts';
import { createRateLimiter } from './rateLimit.ts';

function invoke(
  middleware: ReturnType<typeof createRateLimiter>,
  options: { ip?: string; uid?: string },
) {
  let nextCount = 0;
  let statusCode = 200;
  let jsonBody: unknown;
  const headers = new Map<string, string>();

  const req = {
    user: options.uid ? ({ uid: options.uid } as AuthRequest['user']) : undefined,
    ip: options.ip ?? '198.51.100.10',
    socket: { remoteAddress: options.ip ?? '198.51.100.10' },
  } as unknown as AuthRequest;

  const res = {
    setHeader(name: string, value: string) {
      headers.set(name, value);
      return this;
    },
    status(code: number) {
      statusCode = code;
      return this;
    },
    json(body: unknown) {
      jsonBody = body;
      return this;
    },
  } as unknown as Response;

  middleware(req, res, (() => {
    nextCount += 1;
  }) as NextFunction);

  return { nextCount, statusCode, jsonBody, headers };
}

test('limits guest requests per IP and returns Retry-After on overflow', () => {
  const limiter = createRateLimiter({
    windowMs: 60_000,
    maxAuthenticated: 5,
    maxGuest: 2,
    label: 'test uploads',
  });

  assert.equal(invoke(limiter, { ip: '198.51.100.10' }).nextCount, 1);
  assert.equal(invoke(limiter, { ip: '198.51.100.10' }).nextCount, 1);

  const blocked = invoke(limiter, { ip: '198.51.100.10' });
  assert.equal(blocked.nextCount, 0);
  assert.equal(blocked.statusCode, 429);
  assert.match(blocked.headers.get('Retry-After') ?? '', /^\d+$/);
  assert.match(String((blocked.jsonBody as { error?: string }).error), /test uploads/);
});

test('denies guests immediately when the route has a zero guest allowance', () => {
  const limiter = createRateLimiter({
    windowMs: 60_000,
    maxAuthenticated: 5,
    maxGuest: 0,
    label: 'authenticated-only route',
  });

  const blocked = invoke(limiter, { ip: '198.51.100.10' });
  assert.equal(blocked.nextCount, 0);
  assert.equal(blocked.statusCode, 429);
  assert.equal(blocked.headers.get('Retry-After'), '60');
  assert.match(
    String((blocked.jsonBody as { error?: string }).error),
    /not available to guests/,
  );
});

test('keeps guest IP buckets separate', () => {
  const limiter = createRateLimiter({
    windowMs: 60_000,
    maxAuthenticated: 5,
    maxGuest: 1,
    label: 'test route',
  });

  assert.equal(invoke(limiter, { ip: '198.51.100.10' }).nextCount, 1);
  assert.equal(invoke(limiter, { ip: '198.51.100.11' }).nextCount, 1);
  assert.equal(invoke(limiter, { ip: '198.51.100.10' }).statusCode, 429);
  assert.equal(invoke(limiter, { ip: '198.51.100.11' }).statusCode, 429);
});

test('uses the authenticated user ID rather than the changing client IP', () => {
  const limiter = createRateLimiter({
    windowMs: 60_000,
    maxAuthenticated: 1,
    maxGuest: 5,
    label: 'test user route',
  });

  assert.equal(invoke(limiter, { uid: 'user-123', ip: '198.51.100.10' }).nextCount, 1);
  const blocked = invoke(limiter, { uid: 'user-123', ip: '203.0.113.22' });
  assert.equal(blocked.nextCount, 0);
  assert.equal(blocked.statusCode, 429);

  // A different authenticated user gets an independent allowance.
  assert.equal(invoke(limiter, { uid: 'user-456', ip: '198.51.100.10' }).nextCount, 1);
});
