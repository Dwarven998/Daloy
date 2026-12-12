import { Router, type Request } from 'express';
import { query } from '../../shared/db/pool';
import type { Limiters } from '../../shared/http/rateLimits';
import { currentUser } from '../../shared/http/guards';
import { backTo, body, field, flashOnError, param } from '../../shared/http/forms';
import { COUNTS_JOIN, COUNTS_SQL, decorateEvent } from '../../shared/events/eventReadModel';
import { AppError } from '../../shared/lib/errors';
import { formatDateTime, formatTime } from '../../shared/lib/time';
import type { EventView, EventWithCounts } from '../../shared/types';
import { checkInTicket, getCounter, recentCheckIns, undoCheckIn } from './checkIn';

const VIEW = 'features/check-in/views/checkin';

/** Events staff can check people into: not Draft, recent or upcoming; today's first. */
async function listCheckInEvents(now = new Date()): Promise<EventView[]> {
  const { rows } = await query<EventWithCounts>(
    `SELECT e.*, ${COUNTS_SQL} FROM events e ${COUNTS_JOIN}
      WHERE e.status <> 'draft' AND e.ends_at > $1::timestamptz - interval '2 days'
      ORDER BY (e.ends_at <= $1::timestamptz), abs(extract(epoch FROM (e.starts_at - $1::timestamptz))) ASC`,
    [now],
  );
  return rows.map((e) => decorateEvent(e, now));
}

async function pageData(selectedId: string) {
  const events = await listCheckInEvents();
  const selected = events.find((e) => String(e.id) === selectedId) ?? events.find((e) => e.isEventDay) ?? null;
  const recent = selected ? await recentCheckIns(selected.id, 10) : [];
  return { events, selected, recent };
}

const numericId = (value: unknown, what: string): number => {
  if (!/^\d+$/.test(String(value ?? ''))) throw new AppError(what);
  return Number(value);
};

/** Mounted at /staff — both roles (Organizer and Door staff) may check in. */
export function checkInRoutes(limiters: Limiters): Router {
  const router = Router();

  router.get('/check-in', async (req, res) => {
    const data = await pageData(typeof req.query.event === 'string' ? req.query.event : '');
    res.renderPage(VIEW, { title: 'Check-in', ...data, result: null }, { layout: 'staff' });
  });

  // No-JavaScript fallback: manual entry submitted as a normal form.
  router.post('/check-in', limiters.checkIn, async (req, res) => {
    const eventId = numericId(field(req, 'event_id'), 'Choose an event first.');
    const result = await checkInTicket(currentUser(req), eventId, field(req, 'code'));
    const data = await pageData(String(eventId));
    res.renderPage(VIEW, { title: 'Check-in', ...data, result }, { layout: 'staff' });
  });

  // JSON API used by the camera scanner and the manual entry box.
  router.post('/api/check-in', limiters.checkIn, async (req, res) => {
    const { eventId, code } = body(req);
    const id = numericId(eventId, 'Choose an event first.');
    if (typeof code !== 'string' || !code.trim()) throw new AppError('Enter or scan a ticket code.');
    res.json(await checkInTicket(currentUser(req), id, code));
  });

  router.get('/api/events/:id/check-in-status', async (req, res) => {
    const id = numericId(param(req, 'id'), 'Invalid event.');
    const [counter, recent] = await Promise.all([getCounter(id), recentCheckIns(id, 10)]);
    if (!counter) throw new AppError('Event not found.', { status: 404 });
    res.set('Cache-Control', 'no-store');
    res.json({
      counter,
      recent: recent.map((r) => ({
        id: r.id,
        name: r.full_name,
        ticketCode: r.ticket_code,
        time: formatTime(r.checked_in_at),
        label: formatDateTime(r.checked_in_at),
        by: r.checked_in_by_name,
      })),
    });
  });

  router.post('/api/registrations/:id/undo-check-in', async (req, res) => {
    const reg = await undoCheckIn(currentUser(req), numericId(param(req, 'id'), 'Invalid registration.'));
    res.json({ ok: true, name: reg.full_name, ticketCode: reg.ticket_code, counter: await getCounter(reg.event_id) });
  });

  // Form version (used from the organizer's attendee list and registration page).
  const regId = (req: Request) => Number(param(req, 'id'));
  router.post(
    '/check-ins/:id/undo',
    flashOnError(
      (req) => backTo(req, '/staff/check-in'),
      async (req, res) => {
        const reg = await undoCheckIn(currentUser(req), numericId(regId(req), 'Invalid registration.'));
        req.flash('success', `Check-in undone for ${reg.full_name}. The ticket is valid again and can be checked in.`);
        res.redirect(303, backTo(req, '/staff/check-in'));
      },
    ),
  );

  return router;
}
