// Registration rules shared by more than one slice (ticket self-service and
// staff attendee management both cancel; several slices show waitlist positions).
import type { PoolClient } from 'pg';
import { query, type Queryable } from '../db/pool';
import { recordAudit } from '../audit/audit';
import { AppError } from '../lib/errors';
import type { RegistrationRow, RegistrationWithEvent, StaffUser } from '../types';

/** Position (1-based) of a waitlisted registration in its event's queue. */
export async function waitlistPosition(
  reg: Pick<RegistrationRow, 'id' | 'event_id' | 'status' | 'waitlisted_at'>,
  client: Queryable | null = null,
): Promise<number | null> {
  if (reg.status !== 'waitlisted') return null;
  const sql = `SELECT count(*)::int + 1 AS position FROM registrations
                WHERE event_id = $1 AND status = 'waitlisted' AND (waitlisted_at, id) < ($2::timestamptz, $3::bigint)`;
  const params = [reg.event_id, reg.waitlisted_at, reg.id];
  const { rows } = client ? await client.query(sql, params) : await query(sql, params);
  return rows[0].position as number;
}

export const REGISTRATION_WITH_EVENT_SQL = `
  SELECT r.*, e.title AS event_title, e.venue AS event_venue, e.starts_at AS event_starts_at,
         e.ends_at AS event_ends_at, e.status AS event_status, e.capacity AS event_capacity,
         ci.name AS checked_in_by_name
    FROM registrations r
    JOIN events e ON e.id = r.event_id
    LEFT JOIN staff_users ci ON ci.id = r.checked_in_by`;

export async function getRegistrationById(id: unknown): Promise<RegistrationWithEvent | null> {
  if (!/^\d+$/.test(String(id ?? ''))) return null;
  const { rows } = await query<RegistrationWithEvent>(`${REGISTRATION_WITH_EVENT_SQL} WHERE r.id = $1`, [id]);
  return rows[0] ?? null;
}

/**
 * Cancels a registration that the caller has already locked (SELECT … FOR UPDATE).
 * Rules: checked-in tickets cannot be cancelled; cancelling releases the spot
 * (cancelled rows don't count toward capacity) and the email may register again.
 * @param staff null when the attendee cancels their own ticket
 */
export async function cancelLockedRegistration(client: PoolClient, reg: RegistrationRow, staff: StaffUser | null): Promise<RegistrationRow> {
  if (reg.status === 'checked_in') {
    throw new AppError(
      'This attendee has already checked in, so the registration cannot be cancelled. Undo the check-in first if it was a mistake.',
      { code: 'CANCEL_CHECKED_IN' },
    );
  }
  if (reg.status === 'cancelled') throw new AppError('This registration is already cancelled.', { code: 'ALREADY_CANCELLED' });
  const { rows } = await client.query<RegistrationRow>(
    `UPDATE registrations
        SET status = 'cancelled', cancelled_at = now(), cancelled_by = $2, cancelled_by_attendee = $3
      WHERE id = $1 AND status IN ('confirmed', 'waitlisted')
      RETURNING *`,
    [reg.id, staff ? staff.id : null, !staff],
  );
  if (!rows[0]) throw new AppError('This registration changed while you were cancelling it. Refresh and try again.');
  await recordAudit(client, {
    staff,
    action: 'registration.cancelled',
    targetType: 'registration',
    targetId: reg.id,
    eventId: reg.event_id,
    details: { full_name: reg.full_name, ticket_code: reg.ticket_code, previous_status: reg.status, by: staff ? 'staff' : 'attendee' },
  });
  return rows[0];
}
