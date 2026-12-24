import type { NextFunction, Request, Response } from 'express';
import type { DecodedIdToken } from 'firebase-admin/auth';
import { adminAuth } from '../../lib/firebase-admin.ts';
import { getOrCreateUser } from '../../db/queries.ts';

export interface DbUser {
  id: number;
  uid: string;
  email: string;
  displayName: string | null;
  photoUrl: string | null;
  theme: string;
}

export interface AuthRequest extends Request {
  user?: DecodedIdToken;
  dbUser?: DbUser;
}

async function resolveToken(req: AuthRequest): Promise<DecodedIdToken | null> {
  const authHeader = req.headers.authorization;
  if (!authHeader || !authHeader.startsWith('Bearer ')) {
    return null;
  }
  const token = authHeader.slice('Bearer '.length).trim();
  if (!token) return null;
  return adminAuth.verifyIdToken(token);
}

export const requireAuth = async (
  req: AuthRequest,
  res: Response,
  next: NextFunction,
): Promise<void> => {
  // The API router runs optionalAuth before route handlers. Reuse that verified
  // Firebase identity and database row instead of verifying the same JWT and
  // performing a second get-or-create query for every protected request.
  if (req.user && req.dbUser) {
    next();
    return;
  }

  try {
    const decoded = await resolveToken(req);
    if (!decoded) {
      res.status(401).json({ error: 'Authentication required. Please sign in.' });
      return;
    }
    req.user = decoded;
    const dbUser = await getOrCreateUser({
      uid: decoded.uid,
      email: decoded.email ?? '',
      displayName: decoded.name ?? null,
      photoUrl: decoded.picture ?? null,
    });
    req.dbUser = dbUser;
    next();
  } catch (error) {
    console.error('Auth verification error:', error);
    res.status(401).json({ error: 'Invalid or expired sign-in token.' });
  }
};

export const optionalAuth = async (
  req: AuthRequest,
  _res: Response,
  next: NextFunction,
): Promise<void> => {
  try {
    const decoded = await resolveToken(req);
    if (decoded) {
      req.user = decoded;
      req.dbUser = await getOrCreateUser({
        uid: decoded.uid,
        email: decoded.email ?? '',
        displayName: decoded.name ?? null,
        photoUrl: decoded.picture ?? null,
      });
    }
  } catch (error) {
    console.warn('Optional auth token ignored:', error);
  }
  next();
};
