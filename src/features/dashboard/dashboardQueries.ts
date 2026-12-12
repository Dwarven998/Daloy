// Dashboard statistics. Every number comes from live database rows (nothing
// cached or hard-coded), using the shared read model so the totals match the
// attendee list exactly.
import { query } from '../../shared/db/pool';
import { COUNTS_JOIN, COUNTS_SQL, decorateEvent } from '../../shared/events/eventReadModel';
import { addDaysKey, formatShortDate, manilaDateKey } from '../../shared/lib/time';
import type { AuditLogRow, EventView, EventWithCounts } from '../../shared/types';

export interface DashboardTotals {
  capacity: number;
  active: number;
  confirmed: number;
  checkedIn: number;
  waitlisted: number;
  cancelled: number;
  noShows: number;
  startedEvents: number;
  checkedInToday: number;
}

export interface DailyPoint {
  day: string;
  label: string;
  count: number;
  isToday: boolean;
}

export interface Overview {
  events: EventView[];
  totals: DashboardTotals;
  daily: DailyPoint[];
}

export async function getOverview(now: Date = new Date()): Promise<Overview> {
  // Upcoming and in-progress events (Draft excluded: they take no registrations).
  const { rows } = await query<EventWithCounts>(
    `SELECT e.*, ${COUNTS_SQL} FROM events e ${COUNTS_JOIN}
      WHERE e.status <> 'draft' AND e.ends_at > $1
      ORDER BY e.starts_at ASC`,
    [now],
  );
  const events = rows.map((e) => decorateEvent(e, now));

  const totals: DashboardTotals = { capacity: 0, active: 0, confirmed: 0, checkedIn: 0, waitlisted: 0, cancelled: 0, noShows: 0, startedEvents: 0, checkedInToday: 0 };
  for (const e of events) {
    totals.capacity += e.capacity;
    totals.active += e.active_count;
    totals.confirmed += e.confirmed_count;
    totals.checkedIn += e.checked_in_count;
    totals.waitlisted += e.waitlisted_count;
    totals.cancelled += e.cancelled_count;
    if (e.noShowCount !== null) {
      totals.noShows += e.noShowCount;
      totals.startedEvents += 1;
    }
  }

  const { rows: todayRows } = await query<{ n: number }>(
    `SELECT count(*)::int AS n FROM registrations
      WHERE checked_in_at IS NOT NULL
        AND (checked_in_at AT TIME ZONE 'Asia/Manila')::date = ($1::timestamptz AT TIME ZONE 'Asia/Manila')::date`,
    [now],
  );
  totals.checkedInToday = todayRows[0].n;

  return { events, totals, daily: await dailyRegistrations(now, 14) };
}

/** New registrations per Manila calendar day, oldest first, zero-filled. */
export async function dailyRegistrations(now: Date = new Date(), days = 14): Promise<DailyPoint[]> {
  const todayKey = manilaDateKey(now);
  const startKey = addDaysKey(todayKey, -(days - 1));
  const { rows } = await query<{ day: string; n: number }>(
    `SELECT to_char((registered_at AT TIME ZONE 'Asia/Manila')::date, 'YYYY-MM-DD') AS day, count(*)::int AS n
       FROM registrations
      WHERE registered_at >= ($1::date)::timestamp AT TIME ZONE 'Asia/Manila'
      GROUP BY 1`,
    [startKey],
  );
  const byDay = new Map(rows.map((r) => [r.day, r.n]));
  return Array.from({ length: days }, (_, i) => {
    const key = addDaysKey(startKey, i);
    return { day: key, label: formatShortDate(new Date(`${key}T12:00:00+08:00`)), count: byDay.get(key) ?? 0, isToday: key === todayKey };
  });
}

export async function recentActivity(limit = 8): Promise<AuditLogRow[]> {
  const { rows } = await query<AuditLogRow>(
    `SELECT a.*, e.title AS event_title
       FROM audit_logs a LEFT JOIN events e ON e.id = a.event_id
      WHERE a.action <> 'auth.login'
      ORDER BY a.created_at DESC, a.id DESC LIMIT $1`,
    [limit],
  );
  return rows;
}
