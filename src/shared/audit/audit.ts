// Audit trail: who did what, to which record, and when.
// Every slice that changes important data calls record() inside its own
// transaction so the entry commits (or rolls back) together with the change.
import { query, type Queryable } from '../db/pool';
import type { AuditLogRow, StaffUser } from '../types';

export const AUDIT_ACTIONS = {
  'event.created': 'Event created',
  'event.updated': 'Event edited',
  'event.published': 'Event published',
  'event.closed': 'Event closed',
  'registration.cancelled': 'Registration cancelled',
  'waitlist.promoted': 'Waitlist promotion',
  'checkin.success': 'Check-in',
  'checkin.undone': 'Check-in undone',
  'staff.created': 'Staff account created',
  'staff.updated': 'Staff account updated',
  'staff.password_reset': 'Staff password reset',
  'auth.login': 'Signed in',
} as const;

export type AuditAction = keyof typeof AUDIT_ACTIONS;

export function isAuditAction(value: unknown): value is AuditAction {
  return typeof value === 'string' && value in AUDIT_ACTIONS;
}

type Actor = Pick<StaffUser, 'id' | 'name' | 'username'> | null;

export function actorLabel(staff: Actor): string {
  return staff ? `${staff.name} (@${staff.username})` : 'Attendee (self-service)';
}

export interface AuditEntry {
  staff: Actor;
  action: AuditAction;
  targetType: 'event' | 'registration' | 'staff_user';
  targetId: number | string;
  eventId?: number | null;
  details?: Record<string, unknown>;
}

export async function recordAudit(client: Queryable | null, entry: AuditEntry): Promise<void> {
  const { staff, action, targetType, targetId, eventId = null, details = {} } = entry;
  const sql = `INSERT INTO audit_logs (staff_user_id, actor_label, action, target_type, target_id, event_id, details)
               VALUES ($1, $2, $3, $4, $5, $6, $7)`;
  const params = [staff ? staff.id : null, actorLabel(staff), action, targetType, String(targetId), eventId, JSON.stringify(details)];
  if (client) await client.query(sql, params);
  else await query(sql, params);
}

const str = (v: unknown, fallback = ''): string => (v === undefined || v === null || v === '' ? fallback : String(v));

/** One-line, human-readable description of an entry. */
export function describeAudit(entry: Pick<AuditLogRow, 'action' | 'details' | 'event_title'>): string {
  const d = (entry.details || {}) as Record<string, unknown>;
  const title = str(d.title, str(entry.event_title, 'an event'));
  switch (entry.action) {
    case 'event.created':
      return `Created event “${title}”`;
    case 'event.updated': {
      const fields = Object.keys((d.changes as object) || {});
      return `Edited “${title}”${fields.length ? ` (${fields.join(', ')})` : ''}`;
    }
    case 'event.published':
      return `Published “${title}”`;
    case 'event.closed':
      return `Closed “${title}” to new registrations`;
    case 'registration.cancelled':
      return `Cancelled ${str(d.full_name, 'a registration')} (${str(d.ticket_code)}, was ${str(d.previous_status, 'active')})`;
    case 'waitlist.promoted':
      return `Promoted ${str(d.full_name, 'an attendee')} from the waitlist (${str(d.ticket_code)})`;
    case 'checkin.success':
      return `Checked in ${str(d.full_name, 'an attendee')} (${str(d.ticket_code)})`;
    case 'checkin.undone':
      return `Undid check-in for ${str(d.full_name, 'an attendee')} (${str(d.ticket_code)})`;
    case 'staff.created':
      return `Created ${d.role === 'organizer' ? 'organizer' : 'door staff'} account @${str(d.username)}`;
    case 'staff.updated':
      return `Updated staff account @${str(d.username)}${d.changes ? ` (${Object.keys(d.changes as object).join(', ')})` : ''}`;
    case 'staff.password_reset':
      return `Reset password for @${str(d.username)}`;
    case 'auth.login':
      return 'Signed in';
    default:
      return entry.action;
  }
}
