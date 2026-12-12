// Use cases: create, edit, publish and close events (Organizer only).
import { transaction } from '../../shared/db/pool';
import { recordAudit } from '../../shared/audit/audit';
import { AppError, NotFoundError } from '../../shared/lib/errors';
import { prefixFromTitle } from '../../shared/lib/tickets';
import type { EventInput } from '../../shared/lib/validation';
import type { EventRow, StaffUser } from '../../shared/types';

export async function createEvent(staff: StaffUser, data: EventInput): Promise<EventRow> {
  return transaction(async (client) => {
    const { rows } = await client.query<EventRow>(
      `INSERT INTO events (title, description, venue, starts_at, ends_at, capacity, status, ticket_prefix, created_by, updated_by)
       VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $9) RETURNING *`,
      [data.title, data.description, data.venue, data.starts_at, data.ends_at, data.capacity, data.status, prefixFromTitle(data.title), staff.id],
    );
    const event = rows[0];
    await recordAudit(client, {
      staff,
      action: 'event.created',
      targetType: 'event',
      targetId: event.id,
      eventId: event.id,
      details: { title: event.title, status: event.status, capacity: event.capacity, starts_at: event.starts_at },
    });
    return event;
  });
}

const TRACKED_FIELDS = ['title', 'description', 'venue', 'starts_at', 'ends_at', 'capacity', 'status'] as const;

function sameValue(a: unknown, b: unknown): boolean {
  if (a instanceof Date || b instanceof Date) return new Date(a as Date).getTime() === new Date(b as Date).getTime();
  return String(a) === String(b);
}

/**
 * Edits an event. The event row is locked (FOR UPDATE) — the same lock that
 * registrations take — so the "capacity can't go below active registrations"
 * check cannot race with someone registering at the same moment.
 */
export async function updateEvent(staff: StaffUser, id: number, data: EventInput): Promise<{ event: EventRow; changed: boolean }> {
  return transaction(async (client) => {
    const { rows } = await client.query<EventRow>('SELECT * FROM events WHERE id = $1 FOR UPDATE', [id]);
    const current = rows[0];
    if (!current) throw new NotFoundError('Event not found.');

    const { rows: countRows } = await client.query<{ n: number }>(
      `SELECT count(*)::int AS n FROM registrations WHERE event_id = $1 AND status IN ('confirmed', 'checked_in')`,
      [id],
    );
    const active = countRows[0].n;
    if (data.capacity < active) {
      throw new AppError(
        `Capacity can’t be lower than the ${active} people already registered. Keep it at ${active} or more, or cancel registrations first.`,
        { fields: { capacity: `Must be at least ${active} (current active registrations).` } },
      );
    }

    const changes: Record<string, { from: unknown; to: unknown }> = {};
    for (const f of TRACKED_FIELDS) {
      if (!sameValue(current[f], data[f])) {
        changes[f] = f === 'description' ? { from: '(previous text)', to: '(new text)' } : { from: current[f], to: data[f] };
      }
    }
    if (!Object.keys(changes).length) return { event: current, changed: false };

    const { rows: updated } = await client.query<EventRow>(
      `UPDATE events SET title = $2, description = $3, venue = $4, starts_at = $5, ends_at = $6,
              capacity = $7, status = $8, updated_by = $9, updated_at = now()
        WHERE id = $1 RETURNING *`,
      [id, data.title, data.description, data.venue, data.starts_at, data.ends_at, data.capacity, data.status, staff.id],
    );
    await recordAudit(client, {
      staff,
      action: 'event.updated',
      targetType: 'event',
      targetId: id,
      eventId: id,
      details: { title: updated[0].title, changes },
    });
    return { event: updated[0], changed: true };
  });
}

/** Quick Publish / Close action from the event page. */
export async function changeEventStatus(staff: StaffUser, id: number, status: 'published' | 'closed'): Promise<EventRow> {
  return transaction(async (client) => {
    const { rows } = await client.query<EventRow>('SELECT * FROM events WHERE id = $1 FOR UPDATE', [id]);
    const current = rows[0];
    if (!current) throw new NotFoundError('Event not found.');
    if (current.status === status) return current;
    if (status === 'published' && new Date(current.ends_at) <= new Date()) {
      throw new AppError('This event has already ended, so it cannot be published.');
    }
    const { rows: updated } = await client.query<EventRow>(
      'UPDATE events SET status = $2, updated_by = $3, updated_at = now() WHERE id = $1 RETURNING *',
      [id, status, staff.id],
    );
    await recordAudit(client, {
      staff,
      action: status === 'closed' ? 'event.closed' : 'event.published',
      targetType: 'event',
      targetId: id,
      eventId: id,
      details: { title: current.title, from: current.status, to: status },
    });
    return updated[0];
  });
}
