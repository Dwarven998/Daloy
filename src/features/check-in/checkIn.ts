// Use cases: check a ticket in, and undo an accidental check-in.
//
// Result types shown on the check-in screen (text + colour + icon):
//   success        green   "Checked in" + attendee name
//   already        yellow  "Already checked in" + original time
//   waitlisted     red     "On waitlist — not confirmed"
//   cancelled      red     "Cancelled"
//   invalid        red     "Invalid ticket" (unknown, forged, or other event)
//   not_event_day  red     "Not the event day" (valid ticket, wrong day)
//
// Order of checks follows the assignment: (1) does the code belong to the
// selected event, (2) what is its status. Only a Confirmed ticket is checked in.
import type { PoolClient } from 'pg';
import { query, transaction } from '../../shared/db/pool';
import { recordAudit } from '../../shared/audit/audit';
import { AppError, NotFoundError } from '../../shared/lib/errors';
import { parseTicketCode } from '../../shared/lib/tickets';
import { formatDate, formatDateTime, manilaDateKey } from '../../shared/lib/time';
import type { EventRow, RegistrationRow, StaffUser } from '../../shared/types';

export type CheckInType = 'success' | 'already' | 'waitlisted' | 'cancelled' | 'invalid' | 'not_event_day';

export interface Counter {
  capacity: number;
  checked_in: number;
  registered: number;
  waitlisted: number;
}

export interface CheckInResult {
  type: CheckInType;
  tone: 'success' | 'warning' | 'danger';
  title: string;
  reason?: 'unrecognised' | 'not_found' | 'other_event';
  message?: string;
  attendee?: { name: string; ticketCode: string };
  registrationId?: number;
  checkedInAt?: Date | null;
  checkedInAtLabel?: string;
  checkedInBy?: string | null;
  counter?: Counter | null;
}

const TITLES: Record<CheckInType, string> = {
  success: 'Checked in',
  already: 'Already checked in',
  waitlisted: 'On waitlist — not confirmed',
  cancelled: 'Cancelled',
  invalid: 'Invalid ticket',
  not_event_day: 'Not the event day',
};

function result(type: CheckInType, extra: Partial<CheckInResult> = {}): CheckInResult {
  const tone = type === 'success' ? 'success' : type === 'already' ? 'warning' : 'danger';
  return { type, tone, title: TITLES[type], ...extra };
}

export async function getCounter(eventId: number | string): Promise<Counter | null> {
  const { rows } = await query<Counter>(
    `SELECT e.capacity,
            count(r.*) FILTER (WHERE r.status = 'checked_in')::int AS checked_in,
            count(r.*) FILTER (WHERE r.status IN ('confirmed', 'checked_in'))::int AS registered,
            count(r.*) FILTER (WHERE r.status = 'waitlisted')::int AS waitlisted
       FROM events e LEFT JOIN registrations r ON r.event_id = e.id
      WHERE e.id = $1 GROUP BY e.id`,
    [eventId],
  );
  return rows[0] ?? null;
}

async function alreadyResult(client: PoolClient, reg: RegistrationRow, attendee: CheckInResult['attendee']): Promise<CheckInResult> {
  const { rows } = await client.query<{ name: string }>('SELECT name FROM staff_users WHERE id = $1', [reg.checked_in_by]);
  return result('already', {
    attendee,
    registrationId: reg.id,
    checkedInAt: reg.checked_in_at,
    checkedInAtLabel: formatDateTime(reg.checked_in_at),
    checkedInBy: rows[0]?.name ?? null,
  });
}

/**
 * The decisive write is a conditional UPDATE (… WHERE status = 'confirmed').
 * Postgres row-locks the ticket while updating, so when two devices scan the
 * same ticket at the same moment the second UPDATE waits, re-reads the
 * now-'checked_in' row, matches nothing, and that device gets
 * "Already checked in" — never a second "Checked in".
 */
export async function checkInTicket(staff: StaffUser, eventId: number, rawCode: string, now: Date = new Date()): Promise<CheckInResult> {
  const { rows: eventRows } = await query<EventRow>('SELECT * FROM events WHERE id = $1', [eventId]);
  const event = eventRows[0];
  if (!event || event.status === 'draft') throw new NotFoundError('Choose a valid event first.');

  const code = parseTicketCode(rawCode);
  // Made-up, sequential or edited codes fail the signature check and never touch the DB.
  if (!code) return { ...result('invalid', { reason: 'unrecognised' }), counter: await getCounter(event.id) };

  const outcome = await transaction(async (client) => {
    const { rows } = await client.query<RegistrationRow>('SELECT * FROM registrations WHERE ticket_code = $1', [code]);
    const reg = rows[0];
    // 1) Does the ticket belong to the selected event?
    if (!reg || reg.event_id !== event.id) return result('invalid', { reason: reg ? 'other_event' : 'not_found' });

    // 2) What is its status?
    const attendee = { name: reg.full_name, ticketCode: reg.ticket_code };
    if (reg.status === 'cancelled') return result('cancelled', { attendee });
    if (reg.status === 'waitlisted') return result('waitlisted', { attendee });
    if (reg.status === 'checked_in') return alreadyResult(client, reg, attendee);

    // Confirmed: check-in only works on the event day (Cebu time).
    const today = manilaDateKey(now);
    if (today < manilaDateKey(event.starts_at) || today > manilaDateKey(event.ends_at)) {
      return result('not_event_day', { attendee, message: `This ticket is valid, but check-in only opens on ${formatDate(event.starts_at)}.` });
    }

    const { rows: updated } = await client.query<RegistrationRow>(
      `UPDATE registrations SET status = 'checked_in', checked_in_at = now(), checked_in_by = $2
        WHERE id = $1 AND status = 'confirmed'
        RETURNING *`,
      [reg.id, staff.id],
    );
    if (!updated[0]) {
      // Lost a race with another device (or a cancellation): report what actually happened.
      const { rows: fresh } = await client.query<RegistrationRow>('SELECT * FROM registrations WHERE id = $1', [reg.id]);
      if (fresh[0].status === 'checked_in') return alreadyResult(client, fresh[0], attendee);
      return result(fresh[0].status === 'cancelled' ? 'cancelled' : 'invalid', { attendee });
    }
    await recordAudit(client, {
      staff,
      action: 'checkin.success',
      targetType: 'registration',
      targetId: reg.id,
      eventId: event.id,
      details: { full_name: reg.full_name, ticket_code: reg.ticket_code },
    });
    return result('success', {
      attendee,
      registrationId: reg.id,
      checkedInAt: updated[0].checked_in_at,
      checkedInAtLabel: formatDateTime(updated[0].checked_in_at),
    });
  });

  return { ...outcome, counter: await getCounter(event.id) };
}

/**
 * Reverts an accidental check-in back to Confirmed so the ticket can be scanned
 * again. Who undid it and when is stored on the row and in the audit log.
 */
export async function undoCheckIn(staff: StaffUser, registrationId: number): Promise<RegistrationRow> {
  return transaction(async (client) => {
    const { rows } = await client.query<RegistrationRow>('SELECT * FROM registrations WHERE id = $1 FOR UPDATE', [registrationId]);
    const reg = rows[0];
    if (!reg) throw new NotFoundError('Registration not found.');
    if (reg.status !== 'checked_in') throw new AppError('This ticket is not checked in, so there is nothing to undo.');
    const { rows: updated } = await client.query<RegistrationRow>(
      `UPDATE registrations
          SET status = 'confirmed', checked_in_at = NULL, checked_in_by = NULL, last_undo_at = now(), last_undo_by = $2
        WHERE id = $1 AND status = 'checked_in'
        RETURNING *`,
      [reg.id, staff.id],
    );
    await recordAudit(client, {
      staff,
      action: 'checkin.undone',
      targetType: 'registration',
      targetId: reg.id,
      eventId: reg.event_id,
      details: {
        full_name: reg.full_name,
        ticket_code: reg.ticket_code,
        original_checked_in_at: reg.checked_in_at,
        original_checked_in_by: reg.checked_in_by,
      },
    });
    return updated[0];
  });
}

export interface RecentCheckIn {
  id: number;
  full_name: string;
  ticket_code: string;
  checked_in_at: Date;
  checked_in_by_name: string | null;
}

export async function recentCheckIns(eventId: number | string, limit = 10): Promise<RecentCheckIn[]> {
  const { rows } = await query<RecentCheckIn>(
    `SELECT r.id, r.full_name, r.ticket_code, r.checked_in_at, s.name AS checked_in_by_name
       FROM registrations r LEFT JOIN staff_users s ON s.id = r.checked_in_by
      WHERE r.event_id = $1 AND r.status = 'checked_in'
      ORDER BY r.checked_in_at DESC LIMIT $2`,
    [eventId, limit],
  );
  return rows;
}
