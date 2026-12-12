// Composition root: wires the shared kernel (security, sessions, rendering)
// and mounts each vertical feature slice.
import path from 'node:path';
import express, { type ErrorRequestHandler, type Request } from 'express';
import helmet from 'helmet';
import session from 'express-session';
import connectPgSimple from 'connect-pg-simple';

import config from './shared/config';
import { pool } from './shared/db/pool';
import { csrf } from './shared/http/csrf';
import { loadUser, requireStaff } from './shared/http/guards';
import { createRateLimiters, type LimitOverrides } from './shared/http/rateLimits';
import { renderSupport } from './shared/http/render';
import { isAppError } from './shared/lib/errors';

import { attendeeRegistrationRoutes } from './features/attendee-registration/routes';
import { ticketRoutes } from './features/tickets/routes';
import { staffAuthRoutes } from './features/staff-auth/routes';
import { dashboardRoutes } from './features/dashboard/routes';
import { eventManagementRoutes } from './features/event-management/routes';
import { attendeeManagementRoutes } from './features/attendee-management/routes';
import { waitlistRoutes } from './features/waitlist/routes';
import { checkInRoutes } from './features/check-in/routes';
import { staffManagementRoutes } from './features/staff-management/routes';
import { auditLogRoutes } from './features/audit-log/routes';
import { accountSettingsRoutes } from './features/account-settings/routes';

// Same paths whether running from src/ (tsx) or dist/ (compiled).
const ROOT = path.resolve(__dirname, '..');
const VIEWS_ROOT = path.join(ROOT, 'src');
const PUBLIC_DIR = path.join(ROOT, 'public');

const PgSession = connectPgSimple(session);

export interface AppOptions {
  rateLimits?: LimitOverrides;
}

const isStaffArea = (req: Request) => Boolean(req.user) && req.originalUrl.startsWith('/staff');

export function createApp(options: AppOptions = {}): express.Express {
  const app = express();
  const limiters = createRateLimiters(options.rateLimits);

  app.set('view engine', 'ejs');
  app.set('views', VIEWS_ROOT);
  app.set('trust proxy', config.isProduction ? 1 : false);
  app.disable('x-powered-by');
  if (config.isProduction) app.enable('view cache');

  app.use(
    helmet({
      contentSecurityPolicy: {
        useDefaults: true,
        directives: {
          'default-src': ["'self'"],
          'script-src': ["'self'"],
          // html5-qrcode sets inline styles on the elements it creates.
          'style-src': ["'self'", "'unsafe-inline'"],
          'img-src': ["'self'", 'data:', 'blob:'],
          'media-src': ["'self'", 'blob:'],
          'connect-src': ["'self'"],
          'font-src': ["'self'"],
          'form-action': ["'self'"],
          'frame-ancestors': ["'none'"],
          'upgrade-insecure-requests': config.isProduction ? [] : null,
        },
      },
      crossOriginEmbedderPolicy: false,
    }),
  );
  app.use((req, res, next) => {
    // The camera is only available to our own pages.
    res.set('Permissions-Policy', 'camera=(self), microphone=(), geolocation=()');
    next();
  });

  app.use(express.static(PUBLIC_DIR, { maxAge: config.isProduction ? '7d' : 0, index: false }));
  app.get('/favicon.ico', (req, res) => res.redirect(301, '/img/favicon.svg'));
  app.get('/healthz', async (req, res) => {
    try {
      await pool.query('SELECT 1');
      res.json({ ok: true });
    } catch {
      res.status(503).json({ ok: false });
    }
  });

  app.use(express.urlencoded({ extended: false, limit: '20kb' }));
  app.use(express.json({ limit: '10kb' }));
  app.use(
    session({
      store: new PgSession({ pool, tableName: 'session', createTableIfMissing: false, pruneSessionInterval: config.isTest ? false : 60 * 15 }),
      name: 'eventpass.sid',
      secret: config.sessionSecret,
      resave: false,
      saveUninitialized: false,
      rolling: true,
      cookie: {
        httpOnly: true,
        sameSite: 'lax',
        secure: config.isProduction,
        maxAge: 12 * 60 * 60 * 1000, // 12 hours: a full event day at the door
      },
    }),
  );
  app.use(renderSupport);
  app.use(loadUser);
  app.use(csrf);

  // ---- Attendee-facing slices ------------------------------------------
  app.use('/', attendeeRegistrationRoutes(limiters));
  app.use('/', ticketRoutes(limiters));

  // ---- Staff slices (every route behind requireStaff; roles per slice) --
  app.use('/staff', staffAuthRoutes(limiters));
  const staff = express.Router();
  staff.use(requireStaff);
  staff.use('/', dashboardRoutes());
  staff.use('/events', eventManagementRoutes());
  staff.use('/registrations', attendeeManagementRoutes());
  staff.use('/', waitlistRoutes());
  staff.use('/', checkInRoutes(limiters));
  staff.use('/team', staffManagementRoutes());
  staff.use('/audit', auditLogRoutes());
  staff.use('/settings', accountSettingsRoutes());
  app.use('/staff', staff);

  // ---- 404 & errors ------------------------------------------------------
  app.use((req, res) => {
    if (req.originalUrl.startsWith('/staff/api/')) return res.status(404).json({ error: 'Not found' });
    res
      .status(404)
      .renderPage(
        'shared/views/errors/error',
        { title: 'Page not found', heading: 'We couldn’t find that page', message: 'The link may be broken, or the page may have moved.' },
        { layout: isStaffArea(req) ? 'staff' : 'public' },
      );
  });

  // Expected AppErrors show their message; anything else is logged and shown
  // generically (no stack traces or SQL details reach the browser).
  const errorHandler: ErrorRequestHandler = (err, req, res, _next) => {
    const known = isAppError(err);
    const rawStatus = (err as { status?: number }).status;
    const status = known ? err.status : rawStatus && rawStatus < 500 ? rawStatus : 500;
    if (status >= 500) console.error('[error]', req.method, req.originalUrl, err);
    const message = known ? err.message : status === 413 ? 'That request was too large.' : status < 500 ? 'That request could not be processed.' : 'Something went wrong on our side. Please try again.';
    if (res.headersSent) return;
    if (req.originalUrl.startsWith('/staff/api/') || req.xhr) {
      res.status(status).json({ error: message });
      return;
    }
    res.status(status).renderPage(
      'shared/views/errors/error',
      {
        title: status === 404 ? 'Not found' : 'Error',
        heading: status === 404 ? 'Not found' : status >= 500 ? 'Something went wrong' : 'We couldn’t do that',
        message,
      },
      { layout: isStaffArea(req) ? 'staff' : 'public' },
    );
  };
  app.use(errorHandler);

  return app;
}
