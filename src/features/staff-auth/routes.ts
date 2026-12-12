import { Router } from 'express';
import type { Limiters } from '../../shared/http/rateLimits';
import { field } from '../../shared/http/forms';
import type { Role } from '../../shared/types';
import { authenticateStaff } from './authenticate';

const VIEW = 'features/staff-auth/views/login';

/** Only same-app staff pages the user's role may open. */
function safeReturnTo(url: string | undefined, role: Role): string | null {
  if (!url || !url.startsWith('/staff') || url.startsWith('//') || url.startsWith('/staff/login') || url.startsWith('/staff/api/')) return null;
  if (role === 'door_staff' && !/^\/staff\/(check-in|settings)/.test(url)) return null;
  return url;
}

const homeFor = (role: Role) => (role === 'door_staff' ? '/staff/check-in' : '/staff');

export function staffAuthRoutes(limiters: Limiters): Router {
  const router = Router();

  router.get('/login', (req, res) => {
    if (req.user) return res.redirect(homeFor(req.user.role));
    res.renderPage(VIEW, { title: 'Staff sign-in', values: {}, error: null }, { layout: 'bare' });
  });

  router.post('/login', limiters.login, async (req, res, next) => {
    const username = field(req, 'username').trim();
    const password = field(req, 'password');
    if (!username || !password) {
      return res.status(422).renderPage(VIEW, { title: 'Staff sign-in', values: { username }, error: 'Enter your username and password.' }, { layout: 'bare' });
    }
    const user = await authenticateStaff(username, password);
    if (!user) {
      return res
        .status(401)
        .renderPage(VIEW, { title: 'Staff sign-in', values: { username }, error: 'Incorrect username or password, or the account is inactive.' }, { layout: 'bare' });
    }
    const returnTo = req.session.returnTo;
    // A new session id on sign-in prevents session fixation.
    req.session.regenerate((err) => {
      if (err) return next(err);
      req.session.staffId = user.id;
      req.session.save((saveErr) => (saveErr ? next(saveErr) : res.redirect(303, safeReturnTo(returnTo, user.role) ?? homeFor(user.role))));
    });
  });

  router.post('/logout', (req, res, next) => {
    req.session.destroy((err) => {
      if (err) return next(err);
      res.clearCookie('eventpass.sid');
      res.redirect(303, '/staff/login');
    });
  });

  return router;
}
