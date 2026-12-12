// Synchronizer-token CSRF protection. A random token is kept in the session and
// must accompany every state-changing request, either as a hidden form field
// (_csrf) or, for fetch() calls, the X-CSRF-Token header.
import crypto from 'node:crypto';
import type { Request, RequestHandler } from 'express';

const SAFE_METHODS = new Set(['GET', 'HEAD', 'OPTIONS']);

function tokenFor(req: Request): string {
  if (!req.session.csrfToken) req.session.csrfToken = crypto.randomBytes(24).toString('base64url');
  return req.session.csrfToken;
}

export const csrf: RequestHandler = (req, res, next) => {
  // A function (csrfToken() in templates) so pages without forms don't create
  // a session for anonymous visitors.
  res.locals.csrfToken = () => tokenFor(req);
  if (SAFE_METHODS.has(req.method)) return next();

  const expected = req.session?.csrfToken;
  const body = req.body as Record<string, unknown> | undefined;
  const provided = (body && typeof body._csrf === 'string' ? body._csrf : '') || req.get('x-csrf-token') || '';
  const ok =
    typeof expected === 'string' &&
    expected.length === provided.length &&
    crypto.timingSafeEqual(Buffer.from(expected), Buffer.from(provided));
  if (ok) return next();

  if (req.originalUrl.startsWith('/staff/api/')) {
    res.status(403).json({ error: 'Your session expired. Refresh the page and try again.' });
    return;
  }
  res.status(403).renderPage(
    'shared/views/errors/error',
    {
      title: 'Session expired',
      heading: 'Your form session expired',
      message: 'For your security, forms can only be submitted from the page they were shown on. Go back, refresh the page, and try again.',
    },
    { layout: req.originalUrl.startsWith('/staff') && req.user ? 'staff' : 'public' },
  );
};
