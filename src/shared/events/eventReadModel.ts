// Shared read model for events: one place that defines how registration counts
// are computed, so every slice (public list, dashboard, attendee list,
// check-in) shows exactly the same numbers.
import { query } from '../db/pool';
import { manilaDateKey, manilaTimeKey } from '../lib/time';
import { NotFoundError } from '../lib/errors';
import type { EventView, EventWithCounts } from '../types';

/** Statuses that occupy a spot. Waitlisted and Cancelled never count. */
export const ACTIVE_STATUSES = ['confirmed', 'checked_in'] as const;

export const COUNTS_SQL = `
  COALESCE(c.confirmed, 0)  AS confirmed_count,
  COALESCE(c.checked_in, 0) AS checked_in_count,
  COALESCE(c.waitlisted, 0) AS waitlisted_count,
  COALESCE(c.cancelled, 0)  AS cancelled_count,
  COALESCE(c.confirmed, 0) + COALESCE(c.checked_in, 0) AS active_count`;

export const COUNTS_JOIN = `
  LEFT JOIN LATERAL (
    SELECT count(*) FILTER (WHERE r.status = 'confirmed')::int  AS confirmed,
           count(*) FILTER (WHERE r.status = 'checked_in')::int AS checked_in,
           count(*) FILTER (WHERE r.status = 'waitlisted')::int AS waitlisted,
           count(*) FILTER (WHERE r.status = 'cancelled')::int  AS cancelled
      FROM registrations r WHERE r.event_id = e.id
  ) c ON true`;

/** Upcoming first (soonest first), then ended (most recent first). */
export const UPCOMING_FIRST_ORDER = `ORDER BY (e.ends_at <= $1::timestamptz), CASE WHEN e.ends_at > $1::timestamptz THEN e.starts_at END ASC, e.starts_at DESC`;

/** Adds derived, display-ready fields to an event row. */
export function decorateEvent(event: EventWithCounts, now: Date = new Date()): EventView {
  const startsAt = new Date(event.starts_at);
  const endsAt = new Date(event.ends_at);
  const active = event.active_count ?? 0;
  const spotsLeft = Math.max(0, event.capacity - active);
  const hasEnded = endsAt <= now;
  const hasStarted = startsAt <= now;
  const todayKey = manilaDateKey(now);
  return {
    ...event,
    spotsLeft,
    isFull: spotsLeft === 0,
    hasEnded,
    hasStarted,
    isEventDay: manilaDateKey(startsAt) <= todayKey && todayKey <= manilaDateKey(endsAt),
    isLive: hasStarted && !hasEnded,
    registrationOpen: event.status === 'published' && !hasEnded,
    // No-shows (confirmed but not checked in) are only meaningful once the event starts.
    noShowCount: hasStarted ? event.confirmed_count ?? 0 : null,
    fillPercent: event.capacity ? Math.min(100, Math.round((active / event.capacity) * 100)) : 0,
    checkInPercent: active ? Math.round(((event.checked_in_count ?? 0) / active) * 100) : 0,
    formDate: manilaDateKey(startsAt),
    formStart: manilaTimeKey(startsAt),
    formEnd: manilaTimeKey(endsAt),
  };
}

export const isId = (v: unknown): boolean => /^\d+$/.test(String(v ?? ''));

/** Any event by id, with counts (staff views). */
export async function getEventById(id: unknown, now: Date = new Date()): Promise<EventView | null> {
  if (!isId(id)) return null;
  const { rows } = await query<EventWithCounts>(
    `SELECT e.*, ${COUNTS_SQL}, cb.name AS created_by_name, ub.name AS updated_by_name
       FROM events e ${COUNTS_JOIN}
       LEFT JOIN staff_users cb ON cb.id = e.created_by
       LEFT JOIN staff_users ub ON ub.id = e.updated_by
      WHERE e.id = $1`,
    [id],
  );
  return rows[0] ? decorateEvent(rows[0], now) : null;
}

export async function requireEvent(id: unknown): Promise<EventView> {
  const event = await getEventById(id);
  if (!event) throw new NotFoundError('Event not found.');
  return event;
}

/** Lightweight list for filter dropdowns. */
export async function listEventOptions(): Promise<{ id: number; title: string; starts_at: Date; status: string }[]> {
  const { rows } = await query(
    `SELECT id, title, starts_at, status FROM events e ${UPCOMING_FIRST_ORDER.replace(/\$1::timestamptz/g, 'now()')}`,
  );
  return rows;
}
