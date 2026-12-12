import { Router, type Request } from 'express';
import { currentUser, organizerOnly } from '../../shared/http/guards';
import { backTo, flashOnError, oneOf, pageNumber, param, queryString } from '../../shared/http/forms';
import { listEventOptions, requireEvent } from '../../shared/events/eventReadModel';
import { getRegistrationById, waitlistPosition } from '../../shared/registrations/rules';
import { emailLogsFor, sendTicketEmail } from '../../shared/email/mailer';
import { AppError, NotFoundError } from '../../shared/lib/errors';
import { pagination } from '../../shared/view/helpers';
import { cancelRegistrationAsStaff, listRegistrations } from './registrationAdmin';

const VIEWS = 'features/attendee-management/views';
const STAFF = { layout: 'staff' as const };
const STATUS_FILTERS = ['active', 'confirmed', 'checked_in', 'waitlisted', 'cancelled'] as const;
const regId = (req: Request) => Number(param(req, 'id'));

/** Mounted at /staff/registrations — Organizer only. */
export function attendeeManagementRoutes(): Router {
  const router = Router();
  router.use(organizerOnly);

  router.get('/', async (req, res) => {
    const filters = {
      q: queryString(req, 'q'),
      status: oneOf(req.query.status, STATUS_FILTERS),
      event: /^\d+$/.test(queryString(req, 'event')) ? queryString(req, 'event') : '',
    };
    const page = pageNumber(req);
    const perPage = 25;
    const [{ rows, total }, events] = await Promise.all([
      listRegistrations({ q: filters.q, status: filters.status, eventId: filters.event }, page, perPage),
      listEventOptions(),
    ]);
    res.renderPage(`${VIEWS}/index`, { title: 'Registrations', registrations: rows, events, filters, pager: pagination(total, page, perPage) }, STAFF);
  });

  router.get('/:id', async (req, res) => {
    const reg = await getRegistrationById(param(req, 'id'));
    if (!reg) throw new NotFoundError('Registration not found.');
    const [emails, position] = await Promise.all([emailLogsFor(reg.id), waitlistPosition(reg)]);
    res.renderPage(`${VIEWS}/show`, { title: reg.full_name, reg, emails, position }, STAFF);
  });

  router.post(
    '/:id/cancel',
    flashOnError(
      (req) => backTo(req, `/staff/registrations/${regId(req)}`),
      async (req, res) => {
        const reg = await cancelRegistrationAsStaff(currentUser(req), regId(req));
        req.flash('success', `${reg.full_name}’s registration was cancelled. One spot was released.`);
        res.redirect(303, backTo(req, `/staff/registrations/${regId(req)}`));
      },
    ),
  );

  router.post(
    '/:id/resend-email',
    flashOnError(
      (req) => `/staff/registrations/${regId(req)}`,
      async (req, res) => {
        const reg = await getRegistrationById(param(req, 'id'));
        if (!reg) throw new NotFoundError('Registration not found.');
        if (reg.status === 'cancelled') throw new AppError('Cannot email a cancelled registration.');
        const event = await requireEvent(reg.event_id);
        const kind = reg.status === 'waitlisted' ? 'waitlist_joined' : reg.promoted_at ? 'waitlist_promoted' : 'registration_confirmed';
        const log = await sendTicketEmail(kind, { ...reg, position: await waitlistPosition(reg) }, event);
        if (log.status === 'sent') req.flash('success', `Email sent to ${reg.email}.`);
        else req.flash('danger', `Email was not sent: ${log.error ?? log.status}.`);
        res.redirect(303, `/staff/registrations/${regId(req)}`);
      },
    ),
  );

  return router;
}
