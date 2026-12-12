import { query } from '../../shared/db/pool';
import { COUNTS_JOIN, COUNTS_SQL, UPCOMING_FIRST_ORDER, decorateEvent } from '../../shared/events/eventReadModel';
import type { EventStatus, EventView, EventWithCounts, RegistrationRow, RegistrationStatus } from '../../shared/types';

export interface EventFilters {
  status?: EventStatus | '';
  when?: 'upcoming' | 'past' | '';
  q?: string;
}

const likeEscape = (s: string) => `%${s.replace(/[%_\\]/g, '\\$&')}%`;

export async function listEventsForStaff(filters: EventFilters = {}, now: Date = new Date()): Promise<EventView[]> {
  const where: string[] = [];
  const params: unknown[] = [now];
  if (filters.status) {
    params.push(filters.status);
    where.push(`e.status = $${params.length}`);
  }
  if (filters.q) {
    params.push(likeEscape(filters.q));
    where.push(`(e.title ILIKE $${params.length} OR e.venue ILIKE $${params.length})`);
  }
  if (filters.when === 'upcoming') where.push('e.ends_at > $1');
  if (filters.when === 'past') where.push('e.ends_at <= $1');
  const { rows } = await query<EventWithCounts>(
    `SELECT e.*, ${COUNTS_SQL} FROM events e ${COUNTS_JOIN}
      ${where.length ? `WHERE ${where.join(' AND ')}` : ''}
      ${UPCOMING_FIRST_ORDER}`,
    params,
  );
  return rows.map((e) => decorateEvent(e, now));
}

export type AttendeeStatusFilter = RegistrationStatus | 'active' | '';
export const ATTENDEE_STATUS_FILTERS = ['active', 'confirmed', 'checked_in', 'waitlisted', 'cancelled'] as const;

/**
 * Attendee list for one event. Search matches name, email, or ticket code
 * (with or without dashes, so "cdm7k3p" finds "CDM-7K3P-…").
 */
export async function listAttendees(eventId: number, { q = '', status = '' }: { q?: string; status?: AttendeeStatusFilter } = {}): Promise<RegistrationRow[]> {
  const where = ['r.event_id = $1'];
  const params: unknown[] = [eventId];
  if (status === 'active') where.push(`r.status IN ('confirmed', 'checked_in')`);
  else if (status) {
    params.push(status);
    where.push(`r.status = $${params.length}`);
  }
  if (q) {
    params.push(likeEscape(q));
    const like = `$${params.length}`;
    params.push(likeEscape(q.toUpperCase().replace(/[^A-Z0-9]/g, '')));
    const compact = `$${params.length}`;
    where.push(`(r.full_name ILIKE ${like} OR r.email ILIKE ${like} OR r.ticket_code ILIKE ${like}
                 OR (length(${compact}) > 5 AND replace(r.ticket_code, '-', '') LIKE ${compact}))`);
  }
  const { rows } = await query<RegistrationRow>(
    `SELECT r.*, ci.name AS checked_in_by_name
       FROM registrations r LEFT JOIN staff_users ci ON ci.id = r.checked_in_by
      WHERE ${where.join(' AND ')}
      ORDER BY CASE r.status WHEN 'checked_in' THEN 1 WHEN 'confirmed' THEN 2 WHEN 'waitlisted' THEN 3 ELSE 4 END,
               r.waitlisted_at NULLS FIRST, r.registered_at, r.id`,
    params,
  );
  return rows;
}

export interface WaitlistEntry extends RegistrationRow {
  position: number;
}

/** Waitlist queue for an event, in promotion order. */
export async function listWaitlist(eventId: number): Promise<WaitlistEntry[]> {
  const { rows } = await query<WaitlistEntry>(
    `SELECT r.*, row_number() OVER (ORDER BY r.waitlisted_at, r.id)::int AS position
       FROM registrations r WHERE r.event_id = $1 AND r.status = 'waitlisted'
      ORDER BY r.waitlisted_at, r.id`,
    [eventId],
  );
  return rows;
}
