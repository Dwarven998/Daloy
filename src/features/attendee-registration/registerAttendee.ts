// Use case: an attendee registers for an event.
//
// Capacity is re-checked on the server inside a transaction that first takes a
// row lock on the event (SELECT … FOR UPDATE). Concurrent registrations for the
// same event therefore run one after another: when two people try to take the
// last spot at the same moment, the second one sees the updated count and gets
// "full" (or a waitlist place), so the event can never exceed capacity.
import { transaction } from '../../shared/db/pool';
import { AppError, NotFoundError, isUniqueViolation } from '../../shared/lib/errors';
import { generateAccessToken, generateTicketCode } from '../../shared/lib/tickets';
import { waitlistPosition } from '../../shared/registrations/rules';
import type { RegistrationInput } from '../../shared/lib/validation';
import type { EventRow, RegistrationRow, RegistrationStatus } from '../../shared/types';

export type RegisterResult =
  | { outcome: 'confirmed' | 'waitlisted'; registration: RegistrationRow; position: number | null; event: EventRow }
  | { outcome: 'full'; event: EventRow }
  | { outcome: 'duplicate'; existingStatus: RegistrationStatus | null };

export async function registerAttendee(eventId: number, input: RegistrationInput, { joinWaitlist = false } = {}): Promise<RegisterResult> {
  for (let attempt = 0; attempt < 3; attempt += 1) {
    try {
      return await transaction<RegisterResult>(async (client) => {
        const { rows: eventRows } = await client.query<EventRow>('SELECT * FROM events WHERE id = $1 FOR UPDATE', [eventId]);
        const event = eventRows[0];
        if (!event || event.status === 'draft') throw new NotFoundError('Event not found.');
        if (event.status === 'closed') throw new AppError('Registration for this event is closed.', { code: 'REG_CLOSED' });
        if (new Date(event.ends_at) <= new Date()) throw new AppError('This event has ended.', { code: 'REG_CLOSED' });

        // One active registration per email per event (cancelled ones don't count).
        const { rows: dupRows } = await client.query<{ status: RegistrationStatus }>(
          `SELECT status FROM registrations WHERE event_id = $1 AND lower(email) = lower($2) AND status <> 'cancelled'`,
          [eventId, input.email],
        );
        if (dupRows.length) return { outcome: 'duplicate', existingStatus: dupRows[0].status };

        const { rows: countRows } = await client.query<{ n: number }>(
          `SELECT count(*)::int AS n FROM registrations WHERE event_id = $1 AND status IN ('confirmed', 'checked_in')`,
          [eventId],
        );
        let status: 'confirmed' | 'waitlisted';
        if (countRows[0].n < event.capacity) status = 'confirmed';
        else if (joinWaitlist) status = 'waitlisted';
        else return { outcome: 'full', event };

        const { rows } = await client.query<RegistrationRow>(
          `INSERT INTO registrations (event_id, full_name, email, mobile, ticket_code, access_token, status, waitlisted_at)
           VALUES ($1, $2, $3, $4, $5, $6, $7, CASE WHEN $7 = 'waitlisted' THEN now() END)
           RETURNING *`,
          [eventId, input.full_name, input.email, input.mobile, generateTicketCode(event.ticket_prefix), generateAccessToken(), status],
        );
        const registration = rows[0];
        return { outcome: status, registration, position: await waitlistPosition(registration, client), event };
      });
    } catch (err) {
      // Same email submitted twice at the same instant: the partial unique index
      // rejects the second insert, which we report as a duplicate.
      if (isUniqueViolation(err, 'registrations_one_active_per_email')) return { outcome: 'duplicate', existingStatus: null };
      // Astronomically unlikely random-token collision: retry with new values.
      if (isUniqueViolation(err, 'registrations_ticket_code_key') || isUniqueViolation(err, 'registrations_access_token_key')) continue;
      throw err;
    }
  }
  throw new Error('Could not generate a unique ticket code.');
}
