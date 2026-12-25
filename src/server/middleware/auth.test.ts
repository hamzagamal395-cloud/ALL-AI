import assert from 'node:assert/strict';
import test from 'node:test';
import type { NextFunction, Response } from 'express';
import { requireAuth, type AuthRequest } from './auth.ts';

function createResponse() {
  const state = { statusCode: 200, payload: undefined as unknown };
  const response = {
    status(code: number) {
      state.statusCode = code;
      return this;
    },
    json(payload: unknown) {
      state.payload = payload;
      return this;
    },
  } as unknown as Response;
  return { response, state };
}

test('requireAuth reuses a Firebase identity and database user verified by optionalAuth', async () => {
  const request = {
    user: { uid: 'firebase-user-1' },
    dbUser: {
      id: 17,
      uid: 'firebase-user-1',
      email: 'verified@example.test',
      displayName: null,
      photoUrl: null,
      theme: 'dark',
    },
  } as unknown as AuthRequest;
  const { response, state } = createResponse();
  let nextCalls = 0;

  await requireAuth(request, response, (() => {
    nextCalls += 1;
  }) as NextFunction);

  assert.equal(nextCalls, 1);
  assert.equal(state.statusCode, 200);
  assert.equal(state.payload, undefined);
});

test('requireAuth rejects a request without an authenticated Firebase identity', async () => {
  const request = { headers: {} } as AuthRequest;
  const { response, state } = createResponse();
  let nextCalls = 0;

  await requireAuth(request, response, (() => {
    nextCalls += 1;
  }) as NextFunction);

  assert.equal(nextCalls, 0);
  assert.equal(state.statusCode, 401);
  assert.deepEqual(state.payload, {
    error: 'Authentication required. Please sign in.',
  });
});
