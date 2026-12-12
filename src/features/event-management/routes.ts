import { Router, type Request } from 'express';
import { currentUser, organizerOnly } from '../../shared/http/guards';
import { body, flashOnError, oneOf, param, queryString } from '../../shared/http/forms';
import { requireEvent } from '../../shared/events/eventReadModel';
import { AppError, isAppError } from '../../shared/lib/errors';
import { validateEvent, type EventFormValues } from '../../shared/lib/validation';
import type { EventView } from '../../shared/types';
import { changeEventStatus, createEvent, updateEvent } from './eventCommands';
import { ATTENDEE_STATUS_FILTERS, listAttendees, listEventsForStaff, listWaitlist } from './eventQueries';
import { exportAttendeesCsv } from './exportAttendees';

const VIEWS = 'features/event-management/views';
const STAFF = { layout: 'staff' as const };

function formValuesOf(event: EventView): EventFormValues {
  return {
    title: event.title,
    description: event.description,
    venue: event.venue,
    date: event.formDate,
    start_time: event.formStart,
    end_time: event.formEnd,
    capacity: String(event.capacity),
    status: event.status,
  };
}

const eventId = (req: Request) => Number(param(req, 'id'));

/** Mounted at /staff/events — Organizer only. */
export function eventManagementRoutes(): Router {
  const router = Router();
  router.use(organizerOnly);

  router.get('/', async (req, res) => {
    const filters = {
      status: oneOf(req.query.status, ['draft', 'published', 'closed'] as const),
      when: oneOf(req.query.when, ['upcoming', 'past'] as const),
      q: queryString(req, 'q'),
    };
    const events = await listEventsForStaff(filters);
    res.renderPage(`${VIEWS}/index`, { title: 'Events', events, filters }, STAFF);
  });

  router.get('/new', (req, res) => {
    res.renderPage(`${VIEWS}/form`, { title: 'New event', event: null, values: { status: 'draft', capacity: '30' }, errors: {}, formError: null }, STAFF);
  });

  router.post('/', async (req, res) => {
    const { values, errors, data } = validateEvent(body(req), { isNew: true });
    if (Object.keys(errors).length) {
      return res.status(422).renderPage(`${VIEWS}/form`, { title: 'New event', event: null, values, errors, formError: 'Please fix the highlighted fields.' }, STAFF);
    }
    const event = await createEvent(currentUser(req), data);
    const label = { draft: 'a Draft', published: 'Published', closed: 'Closed' }[event.status];
    req.flash('success', `“${event.title}” was created as ${label}.`);
    res.redirect(303, `/staff/events/${event.id}`);
  });

  router.get('/:id', async (req, res) => {
    const event = await requireEvent(param(req, 'id'));
    const tab = req.query.tab === 'waitlist' ? 'waitlist' : 'attendees';
    const filters = { q: queryString(req, 'q'), status: oneOf(req.query.status, ATTENDEE_STATUS_FILTERS) };
    const [registrations, waitlist] = await Promise.all([listAttendees(event.id, filters), listWaitlist(event.id)]);
    res.renderPage(`${VIEWS}/show`, { title: event.title, event, registrations, waitlist, filters, tab }, STAFF);
  });

  router.get('/:id/edit', async (req, res) => {
    const event = await requireEvent(param(req, 'id'));
    res.renderPage(`${VIEWS}/form`, { title: `Edit ${event.title}`, event, values: formValuesOf(event), errors: {}, formError: null }, STAFF);
  });

  router.post('/:id', async (req, res) => {
    const event = await requireEvent(param(req, 'id'));
    const { values, errors, data } = validateEvent(body(req), { isNew: false, originalStartsAt: event.starts_at });
    const rerender = (errs: Record<string, string>, formError: string) =>
      res.status(422).renderPage(`${VIEWS}/form`, { title: `Edit ${event.title}`, event, values, errors: errs, formError }, STAFF);
    if (Object.keys(errors).length) return rerender(errors, 'Please fix the highlighted fields.');
    try {
      const { changed } = await updateEvent(currentUser(req), event.id, data);
      req.flash(changed ? 'success' : 'info', changed ? 'Event updated.' : 'No changes to save.');
    } catch (err) {
      if (isAppError(err) && err.fields) return rerender(err.fields, err.message);
      throw err;
    }
    res.redirect(303, `/staff/events/${event.id}`);
  });

  router.post(
    '/:id/status',
    flashOnError(
      (req) => `/staff/events/${eventId(req)}`,
      async (req, res) => {
        const status = oneOf(body(req).status, ['published', 'closed'] as const);
        if (!status) throw new AppError('Unsupported status change.');
        const updated = await changeEventStatus(currentUser(req), eventId(req), status);
        req.flash('success', status === 'closed' ? `“${updated.title}” is closed to new registrations.` : `“${updated.title}” is now published and visible to attendees.`);
        res.redirect(303, `/staff/events/${eventId(req)}`);
      },
    ),
  );

  router.get('/:id/export.csv', async (req, res) => {
    const event = await requireEvent(param(req, 'id'));
    const { filename, csv } = await exportAttendeesCsv(event);
    res.set('Content-Type', 'text/csv; charset=utf-8');
    res.set('Content-Disposition', `attachment; filename="${filename}"`);
    res.set('Cache-Control', 'no-store');
    res.send(csv);
  });

  return router;
}
