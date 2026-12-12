// Read side of the attendee journey: published events only.
import { query } from '../../shared/db/pool';
import { COUNTS_JOIN, COUNTS_SQL, UPCOMING_FIRST_ORDER, decorateEvent, isId } from '../../shared/events/eventReadModel';
import type { EventView, EventWithCounts } from '../../shared/types';

/** Published events: upcoming (soonest first) and up to 6 recently ended ("Ended"). */
export async function listPublicEvents(now: Date = new Date()): Promise<{ upcoming: EventView[]; ended: EventView[] }> {
  const { rows } = await query<EventWithCounts>(
    `SELECT e.*, ${COUNTS_SQL} FROM events e ${COUNTS_JOIN} WHERE e.status = 'published' ${UPCOMING_FIRST_ORDER}`,
    [now],
  );
  const events = rows.map((e) => decorateEvent(e, now));
  return {
    upcoming: events.filter((e) => !e.hasEnded),
    ended: events.filter((e) => e.hasEnded).slice(0, 6),
  };
}

/** A single event as attendees may see it. Draft and Closed events are hidden. */
export async function getPublicEvent(id: unknown, now: Date = new Date()): Promise<EventView | null> {
  if (!isId(id)) return null;
  const { rows } = await query<EventWithCounts>(
    `SELECT e.*, ${COUNTS_SQL} FROM events e ${COUNTS_JOIN} WHERE e.id = $1 AND e.status = 'published'`,
    [id],
  );
  return rows[0] ? decorateEvent(rows[0], now) : null;
}
