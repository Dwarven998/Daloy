// Basic brute-force protection. The default store is in-memory (per instance);
// see README "Known limitations" for multi-instance deployments.
import { rateLimit, ipKeyGenerator, type Options, type RateLimitRequestHandler } from 'express-rate-limit';
import type { Request, Response } from 'express';

export type LimiterName = 'lookup' | 'register' | 'cancel' | 'login' | 'checkIn';
export type Limiters = Record<LimiterName, RateLimitRequestHandler>;
export type LimitOverrides = Partial<Record<LimiterName, Partial<Options>>>;

function handler(message: string) {
  return (req: Request, res: Response) => {
    const info = (req as Request & { rateLimit?: { resetTime?: Date } }).rateLimit;
    const retry = info?.resetTime ? Math.max(1, Math.ceil((info.resetTime.getTime() - Date.now()) / 1000)) : 60;
    res.set('Retry-After', String(retry));
    if (req.originalUrl.startsWith('/staff/api/')) {
      res.status(429).json({ error: message, rateLimited: true });
      return;
    }
    res.status(429).renderPage('shared/views/errors/error', { title: 'Too many attempts', heading: 'Too many attempts', message }, { layout: req.user ? 'staff' : 'public' });
  };
}

const ipKey = (req: Request) => ipKeyGenerator(req.ip ?? '0.0.0.0');

/** @param overrides tighten or loosen limits (used by tests) */
export function createRateLimiters(overrides: LimitOverrides = {}): Limiters {
  const make = (name: LimiterName, defaults: Partial<Options>, message: string): RateLimitRequestHandler =>
    rateLimit({
      windowMs: 15 * 60 * 1000,
      standardHeaders: 'draft-8',
      legacyHeaders: false,
      handler: handler(message),
      keyGenerator: ipKey,
      ...defaults,
      ...(overrides[name] ?? {}),
    });

  return {
    // Ticket lookup: guessing code + email/mobile combinations.
    lookup: make('lookup', { limit: 10 }, 'Too many ticket lookups from this device. Please wait a few minutes and try again.'),
    register: make('register', { limit: 20 }, 'Too many registration attempts from this device. Please wait a few minutes and try again.'),
    cancel: make('cancel', { limit: 10 }, 'Too many cancellation attempts. Please wait a few minutes and try again.'),
    // Staff sign-in, keyed by IP + username; successful sign-ins don't count.
    login: make(
      'login',
      {
        limit: 10,
        skipSuccessfulRequests: true,
        keyGenerator: (req) => `${ipKey(req)}|${String((req.body as Record<string, unknown>)?.username ?? '').toLowerCase()}`,
      },
      'Too many sign-in attempts. Please wait 15 minutes and try again.',
    ),
    // Check-in scans: generous for a busy door, low enough to stop code guessing.
    checkIn: make(
      'checkIn',
      { windowMs: 60 * 1000, limit: 90, keyGenerator: (req) => (req.user ? `staff:${req.user.id}` : ipKey(req)) },
      'Too many scans in a short time. Wait a few seconds, then scan again.',
    ),
  };
}
