import { Router, type Request, type Response } from 'express';
import type { Limiters } from '../../shared/http/rateLimits';
import { body, param } from '../../shared/http/forms';
import { AppError, isAppError } from '../../shared/lib/errors';
import { validateRegistration, type RegistrationInput } from '../../shared/lib/validation';
import { sendTicketEmail } from '../../shared/email/mailer';
import type { EventView, FieldErrors } from '../../shared/types';
import { getPublicEvent, listPublicEvents } from './queries';
import { registerAttendee } from './registerAttendee';

const VIEWS = 'features/attendee-registration/views';

interface Notice {
  tone: 'warning' | 'danger';
  text: string;
  link?: { href: string; label: string };
}

function renderEvent(
  res: Response,
  event: EventView,
  extra: { values?: Partial<RegistrationInput>; errors?: FieldErrors; notice?: Notice | null } = {},
  status = 200,
): void {
  res.status(status).renderPage(`${VIEWS}/event`, { title: event.title, event, values: {}, errors: {}, notice: null, ...extra });
}

async function requirePublicEvent(req: Request): Promise<EventView> {
  const event = await getPublicEvent(param(req, 'id'));
  if (!event) throw new AppError('This event does not exist or is not open to the public.', { status: 404 });
  return event;
}

export function attendeeRegistrationRoutes(limiters: Limiters): Router {
  const router = Router();

  router.get('/', async (req, res) => {
    const { upcoming, ended } = await listPublicEvents();
    res.renderPage(`${VIEWS}/events`, { title: 'Upcoming events', upcoming, ended });
  });

  router.get('/events/:id', async (req, res) => {
    renderEvent(res, await requirePublicEvent(req));
  });

  router.post('/events/:id/register', limiters.register, async (req, res) => {
    const event = await requirePublicEvent(req);
    const { values, errors } = validateRegistration(body(req));
    if (Object.keys(errors).length) return renderEvent(res, event, { values, errors }, 422);

    const joinWaitlist = body(req).intent === 'waitlist';
    let result;
    try {
      result = await registerAttendee(event.id, values, { joinWaitlist });
    } catch (err) {
      if (isAppError(err) && err.code === 'REG_CLOSED') {
        const fresh = (await getPublicEvent(event.id)) ?? event;
        return renderEvent(res, fresh, { values, notice: { tone: 'danger', text: err.message } }, 409);
      }
      throw err;
    }

    if (result.outcome === 'duplicate' || result.outcome === 'full') {
      const fresh = (await getPublicEvent(event.id)) ?? event;
      if (result.outcome === 'duplicate') {
        return renderEvent(
          res,
          fresh,
          {
            values,
            errors: { email: 'This email is already registered for this event.' },
            notice: {
              tone: 'warning',
              text: 'You’re already registered for this event with this email. You can find your existing ticket with its ticket code and your email.',
              link: { href: '/tickets/find', label: 'Find my ticket' },
            },
          },
          409,
        );
      }
      return renderEvent(
        res,
        fresh,
        { values, notice: { tone: 'warning', text: 'Sorry, the last spot was just taken. This event is now full, but you can join the waitlist below.' } },
        409,
      );
    }

    const registration = { ...result.registration, position: result.position };
    const kind = result.outcome === 'waitlisted' ? 'waitlist_joined' : 'registration_confirmed';
    const emailLog = await sendTicketEmail(kind, registration, result.event);
    req.session.lastEmail = { token: registration.access_token, status: emailLog.status };

    if (result.outcome === 'waitlisted') {
      req.flash('warning', `You’re #${result.position} on the waitlist. This is not a confirmed ticket yet.`);
    } else {
      req.flash('success', 'You’re registered! Your ticket is below.');
    }
    res.redirect(303, `/t/${registration.access_token}`);
  });

  return router;
}
