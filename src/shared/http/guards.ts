// Authentication and role guards. All access control is enforced here on the
// server; hiding navigation links in the UI is only a convenience.
import type { NextFunction, Request, RequestHandler, Response } from 'express';
import { query } from '../db/pool';
import type { Role, StaffUser } from '../types';

/**
 * Loads the signed-in staff user from the database on every request, so a
 * deactivated or re-roled account takes effect immediately.
 */
export const loadUser: RequestHandler = async (req, res, next) => {
  res.locals.currentUser = null;
  const staffId = req.session?.staffId;
  if (!staffId) return next();
  const { rows } = await query<StaffUser>(
    'SELECT id, name, username, role, is_active, last_login_at, created_at, updated_at FROM staff_users WHERE id = $1',
    [staffId],
  );
  const user = rows[0];
  if (user && user.is_active) {
    req.user = user;
    res.locals.currentUser = user;
  } else {
    delete req.session.staffId;
  }
  next();
};

export function wantsJson(req: Request): boolean {
  return req.originalUrl.startsWith('/staff/api/') || req.get('accept') === 'application/json';
}

/** Any signed-in staff member. Unauthenticated visitors go to the sign-in page. */
export function requireStaff(req: Request, res: Response, next: NextFunction): void {
  if (req.user) return next();
  if (wantsJson(req)) {
    res.status(401).json({ error: 'Your session has expired. Sign in again.' });
    return;
  }
  if (req.method === 'GET') req.session.returnTo = req.originalUrl;
  res.redirect('/staff/login');
}

/** Restricts a route to specific roles. */
export function requireRole(...roles: Role[]): RequestHandler {
  return (req, res, next) => {
    if (!req.user) return requireStaff(req, res, next);
    if (roles.includes(req.user.role)) return next();
    if (wantsJson(req)) {
      res.status(403).json({ error: 'You do not have permission to do that.' });
      return;
    }
    res.status(403).renderPage('shared/views/errors/forbidden', { title: 'Access restricted' }, { layout: 'staff' });
  };
}

export const organizerOnly = requireRole('organizer');

/** The signed-in user; only call after requireStaff. */
export function currentUser(req: Request): StaffUser {
  if (!req.user) throw new Error('currentUser() used on an unauthenticated route');
  return req.user;
}
