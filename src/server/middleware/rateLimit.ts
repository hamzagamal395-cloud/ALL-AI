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
  const maxTrackedBuckets = 20_000;
  let lastCleanupAt = 0;

  return (req: AuthRequest, res: Response, next: NextFunction): void => {
    const now = Date.now();

    // IP-based keys are attacker-controlled. Periodically remove expired buckets and
    // cap the map so a stream of unique IPs cannot grow process memory without bound.
    if (now - lastCleanupAt >= options.windowMs) {
      for (const [bucketKey, bucket] of buckets) {
        if (!bucket.timestamps.some((timestamp) => now - timestamp < options.windowMs)) {
          buckets.delete(bucketKey);
        }
      }
      lastCleanupAt = now;
    }

    const limit = req.user?.uid ? options.maxAuthenticated : options.maxGuest;
    if (limit <= 0) {
      const retryAfterSec = Math.max(1, Math.ceil(options.windowMs / 1000));
      res.setHeader('Retry-After', String(retryAfterSec));
      res.status(429).json({
        error: `Rate limit reached for ${options.label}. This endpoint is not available to guests.`,
      });
      return;
    }

    const key = req.user?.uid
      ? `uid:${req.user.uid}`
      : `ip:${req.ip || req.socket.remoteAddress || 'unknown'}`;

    let bucket = buckets.get(key);
    if (!bucket) {
      bucket = { timestamps: [] };
    } else {
      // Refresh insertion order so overflow evicts the least recently used key.
      buckets.delete(key);
    }
    buckets.set(key, bucket);

    if (buckets.size > maxTrackedBuckets) {
      const oldestKey = buckets.keys().next().value;
      if (oldestKey !== undefined) buckets.delete(oldestKey);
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
