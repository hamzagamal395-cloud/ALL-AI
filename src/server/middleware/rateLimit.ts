import type { NextFunction, Response } from 'express';
import type { AuthRequest } from './auth.ts';

interface RateBucket {
  timestamps: number[];
}

export function createRateLimiter(options: {
  windowMs: number;
  maxAuthenticated: number;
  maxGuest: number;
  label: string;
}) {
  const buckets = new Map<string, RateBucket>();

  return (req: AuthRequest, res: Response, next: NextFunction): void => {
    const now = Date.now();
    const key = req.user?.uid
      ? `uid:${req.user.uid}`
      : `ip:${req.ip || req.socket.remoteAddress || 'unknown'}`;
    const limit = req.user?.uid ? options.maxAuthenticated : options.maxGuest;

    let bucket = buckets.get(key);
    if (!bucket) {
      bucket = { timestamps: [] };
      buckets.set(key, bucket);
    }

    bucket.timestamps = bucket.timestamps.filter((t) => now - t < options.windowMs);

    if (bucket.timestamps.length >= limit) {
      const retryAfterSec = Math.ceil((options.windowMs - (now - bucket.timestamps[0])) / 1000);
      res.setHeader('Retry-After', String(Math.max(1, retryAfterSec)));
      res.status(429).json({
        error: `Rate limit reached for ${options.label}. Please wait ${Math.max(1, retryAfterSec)}s before trying again.`,
      });
      return;
    }

    bucket.timestamps.push(now);
    next();
  };
}
