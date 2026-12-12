import { Router, type Request } from 'express';
import { query } from '../../shared/db/pool';
import { currentUser, organizerOnly } from '../../shared/http/guards';
import { backTo, field, flashOnError, param } from '../../shared/http/forms';
import { COUNTS_JOIN, COUNTS_SQL, decorateEvent } from '../../shared/events/eventReadModel';
import { sendTicketEmail } from '../../shared/email/mailer';
import type { EventView, EventWithCounts, RegistrationRow } from '../../shared/types';
import { promoteNext } from './promoteNext';

interface Queue {
  event: EventView;
  queue: (RegistrationRow & { position: number })[];
}

/** Upcoming events that have people waiting, each with its queue in order. */
async function listQueues(now = new Date()): Promise<Queue[]> {
  const { rows } = await query<EventWithCounts>(
    `SELECT e.*, ${COUNTS_SQL} FROM events e ${COUNTS_JOIN}
      WHERE e.status <> 'draft' AND e.ends_at > $1 ORDER BY e.starts_at`,
    [now],
  );
  const { rows: waiting } = await query<RegistrationRow & { position: number }>(
    `SELECT r.*, row_number() OVER (PARTITION BY r.event_id ORDER BY r.waitlisted_at, r.id)::int AS position
       FROM registrations r JOIN events e ON e.id = r.event_id
      WHERE r.status = 'waitlisted' AND e.ends_at > $1
      ORDER BY r.event_id, position`,
    [now],
  );
  return rows.map((e) => ({ event: decorateEvent(e, now), queue: waiting.filter((w) => w.event_id === e.id) }));
}

const eventId = (req: Request) => Number(param(req, 'id'));

/** Mounted at /staff — Organizer only. */
export function waitlistRoutes(): Router {
  const router = Router();

  router.get('/waitlist', organizerOnly, async (req, res) => {
    const queues = await listQueues();
    res.renderPage('features/waitlist/views/waitlist', { title: 'Waitlist', queues }, { layout: 'staff' });
  });

  router.post(
    '/events/:id/waitlist/promote',
    organizerOnly,
    flashOnError(
      (req) => backTo(req, `/staff/events/${eventId(req)}?tab=waitlist`),
      async (req, res) => {
        const expected = /^\d+$/.test(field(req, 'registration_id')) ? Number(field(req, 'registration_id')) : undefined;
        const { registration, event } = await promoteNext(currentUser(req), eventId(req), expected);
        const log = await sendTicketEmail('waitlist_promoted', registration, event);
        const emailNote =
          log.status === 'sent'
            ? 'A confirmation email with their QR ticket was sent.'
            : log.status === 'skipped'
              ? 'Email is disabled, so no email was sent.'
              : 'The confirmation email could not be sent; see the registration for details.';
        req.flash(log.status === 'failed' ? 'warning' : 'success', `${registration.full_name} was promoted and now has a confirmed ticket. ${emailNote}`);
        res.redirect(303, backTo(req, `/staff/events/${eventId(req)}?tab=waitlist`));
      },
    ),
  );

  return router;
}
