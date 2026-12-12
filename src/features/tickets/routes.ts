import { Router, type Response } from 'express';
import type { Limiters } from '../../shared/http/rateLimits';
import { field, param } from '../../shared/http/forms';
import { AppError, isAppError } from '../../shared/lib/errors';
import { qrPngBuffer, qrSvg } from '../../shared/lib/qr';
import type { FieldErrors, RegistrationWithEvent } from '../../shared/types';
import { cancelOwnTicket, getTicketByAccessToken, lookupTicket } from './ticketQueries';

const VIEWS = 'features/tickets/views';

// Ticket pages are reached through a secret link; keep them out of caches,
// search engines, and Referer headers.
function privatePage(res: Response): void {
  res.set('Cache-Control', 'no-store');
  res.set('X-Robots-Tag', 'noindex, nofollow');
  res.set('Referrer-Policy', 'no-referrer');
}

const hasValidQr = (reg: RegistrationWithEvent) => reg.status === 'confirmed' || reg.status === 'checked_in';

async function renderTicket(
  res: Response,
  reg: RegistrationWithEvent,
  extra: { emailStatus?: string | null; cancelOpen?: boolean; cancelErrors?: FieldErrors; cancelMessage?: string | null } = {},
  status = 200,
): Promise<void> {
  res.status(status).renderPage(`${VIEWS}/ticket`, {
    title: `Ticket · ${reg.event_title}`,
    reg,
    qr: hasValidQr(reg) ? await qrSvg(reg.ticket_code) : null,
    emailStatus: null,
    cancelOpen: false,
    cancelErrors: {},
    cancelMessage: null,
    ...extra,
  });
}

export function ticketRoutes(limiters: Limiters): Router {
  const router = Router();

  router.get('/tickets/find', (req, res) => {
    res.renderPage(`${VIEWS}/find-ticket`, { title: 'Find my ticket', values: {}, notFound: false, errors: {} });
  });

  router.post('/tickets/find', limiters.lookup, async (req, res) => {
    const values = { code: field(req, 'code').trim().slice(0, 64), contact: field(req, 'contact').trim().slice(0, 254) };
    const errors: FieldErrors = {};
    if (!values.code) errors.code = 'Enter your ticket code.';
    if (!values.contact) errors.contact = 'Enter the email or mobile number you registered with.';
    if (Object.keys(errors).length) {
      return res.status(422).renderPage(`${VIEWS}/find-ticket`, { title: 'Find my ticket', values, errors, notFound: false });
    }
    const reg = await lookupTicket(values.code, values.contact);
    if (!reg) {
      // Same response for wrong code, wrong email, or wrong mobile: reveals nothing.
      return res.status(404).renderPage(`${VIEWS}/find-ticket`, { title: 'Find my ticket', values, errors: {}, notFound: true });
    }
    res.redirect(303, `/t/${reg.access_token}`);
  });

  router.get('/t/:token', async (req, res) => {
    privatePage(res);
    const reg = await getTicketByAccessToken(param(req, 'token'));
    if (!reg) throw new AppError('Ticket not found.', { status: 404 });
    let emailStatus: string | null = null;
    if (req.session.lastEmail?.token === reg.access_token) {
      emailStatus = req.session.lastEmail.status;
      delete req.session.lastEmail;
    }
    await renderTicket(res, reg, { emailStatus });
  });

  router.get('/t/:token/qr.png', async (req, res) => {
    privatePage(res);
    const reg = await getTicketByAccessToken(param(req, 'token'));
    if (!reg || !hasValidQr(reg)) throw new AppError('Ticket not found.', { status: 404 });
    res.type('png');
    res.set('Content-Disposition', `attachment; filename="ticket-${reg.ticket_code}.png"`);
    res.send(await qrPngBuffer(reg.ticket_code, 600));
  });

  router.post('/t/:token/cancel', limiters.cancel, async (req, res) => {
    privatePage(res);
    const token = param(req, 'token');
    try {
      await cancelOwnTicket(token, field(req, 'email'));
    } catch (err) {
      if (!isAppError(err) || err.status === 404) throw err;
      const reg = await getTicketByAccessToken(token);
      if (!reg) throw err;
      return renderTicket(
        res,
        reg,
        { cancelOpen: true, cancelErrors: err.fields ?? { email: err.message }, cancelMessage: err.fields ? err.message : null },
        422,
      );
    }
    req.flash('info', 'Your registration has been cancelled and your spot was released.');
    res.redirect(303, `/t/${token}`);
  });

  return router;
}
