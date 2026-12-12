// Use case: promote the first person on an event's waitlist to Confirmed.
//
// The event row is locked (FOR UPDATE), the same lock registrations take, so
// the "is a spot free?" check and the promotion are atomic with respect to any
// concurrent registration or promotion. Promotion activates the attendee's
// existing ticket code: it becomes a valid, scannable ticket.
import { transaction } from '../../shared/db/pool';
import { recordAudit } from '../../shared/audit/audit';
import { AppError, NotFoundError } from '../../shared/lib/errors';
import type { EventRow, RegistrationRow, StaffUser } from '../../shared/types';

export async function promoteNext(staff: StaffUser, eventId: number, expectedRegistrationId?: number): Promise<{ registration: RegistrationRow; event: EventRow }> {
  return transaction(async (client) => {
    const { rows: eventRows } = await client.query<EventRow>('SELECT * FROM events WHERE id = $1 FOR UPDATE', [eventId]);
    const event = eventRows[0];
    if (!event) throw new NotFoundError('Event not found.');
    if (new Date(event.ends_at) <= new Date()) throw new AppError('This event has ended, so nobody can be promoted.');

    const { rows: countRows } = await client.query<{ n: number }>(
      `SELECT count(*)::int AS n FROM registrations WHERE event_id = $1 AND status IN ('confirmed', 'checked_in')`,
      [eventId],
    );
    const active = countRows[0].n;
    if (active >= event.capacity) {
      throw new AppError(`No spot is available: ${active} of ${event.capacity} spots are taken. Cancel a registration or increase capacity first.`, {
        code: 'NO_SPOT',
      });
    }

    const { rows: firstRows } = await client.query<RegistrationRow>(
      `SELECT * FROM registrations WHERE event_id = $1 AND status = 'waitlisted'
        ORDER BY waitlisted_at, id LIMIT 1 FOR UPDATE`,
      [eventId],
    );
    const first = firstRows[0];
    if (!first) throw new AppError('The waitlist for this event is empty.');
    if (expectedRegistrationId && first.id !== expectedRegistrationId) {
      throw new AppError('The waitlist changed. Only the first person in the queue can be promoted; refresh and try again.');
    }

    const { rows } = await client.query<RegistrationRow>(
      `UPDATE registrations SET status = 'confirmed', promoted_at = now(), promoted_by = $2
        WHERE id = $1 AND status = 'waitlisted' RETURNING *`,
      [first.id, staff.id],
    );
    await recordAudit(client, {
      staff,
      action: 'waitlist.promoted',
      targetType: 'registration',
      targetId: first.id,
      eventId: event.id,
      details: { full_name: first.full_name, ticket_code: first.ticket_code, spots_before: event.capacity - active },
    });
    return { registration: rows[0], event };
  });
}
