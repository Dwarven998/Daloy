// Organizer view of all registrations across events, plus staff cancellation.
import { query, transaction } from '../../shared/db/pool';
import { NotFoundError } from '../../shared/lib/errors';
import { cancelLockedRegistration } from '../../shared/registrations/rules';
import type { RegistrationRow, RegistrationStatus, StaffUser } from '../../shared/types';

export interface RegistrationListFilters {
  q?: string;
  status?: RegistrationStatus | 'active' | '';
  eventId?: string;
}

export interface RegistrationListRow extends RegistrationRow {
  event_title: string;
  event_starts_at: Date;
}

const likeEscape = (s: string) => `%${s.replace(/[%_\\]/g, '\\$&')}%`;

export async function listRegistrations(
  filters: RegistrationListFilters,
  page: number,
  perPage: number,
): Promise<{ rows: RegistrationListRow[]; total: number }> {
  const where: string[] = [];
  const params: unknown[] = [];
  if (filters.eventId) {
    params.push(filters.eventId);
    where.push(`r.event_id = $${params.length}`);
  }
  if (filters.status === 'active') where.push(`r.status IN ('confirmed', 'checked_in')`);
  else if (filters.status) {
    params.push(filters.status);
    where.push(`r.status = $${params.length}`);
  }
  if (filters.q) {
    params.push(likeEscape(filters.q));
    const like = `$${params.length}`;
    params.push(likeEscape(filters.q.toUpperCase().replace(/[^A-Z0-9]/g, '')));
    const compact = `$${params.length}`;
    where.push(`(r.full_name ILIKE ${like} OR r.email ILIKE ${like} OR r.ticket_code ILIKE ${like}
                 OR (length(${compact}) > 5 AND replace(r.ticket_code, '-', '') LIKE ${compact}))`);
  }
  const whereSql = where.length ? `WHERE ${where.join(' AND ')}` : '';
  const { rows: countRows } = await query<{ n: number }>(`SELECT count(*)::int AS n FROM registrations r ${whereSql}`, params);
  const listParams = [...params, perPage, (page - 1) * perPage];
  const { rows } = await query<RegistrationListRow>(
    `SELECT r.*, e.title AS event_title, e.starts_at AS event_starts_at
       FROM registrations r JOIN events e ON e.id = r.event_id
       ${whereSql}
      ORDER BY r.registered_at DESC, r.id DESC
      LIMIT $${listParams.length - 1} OFFSET $${listParams.length}`,
    listParams,
  );
  return { rows, total: countRows[0].n };
}

/** Staff cancels any registration (checked-in ones are refused by the shared rule). */
export async function cancelRegistrationAsStaff(staff: StaffUser, registrationId: number): Promise<RegistrationRow> {
  return transaction(async (client) => {
    const { rows } = await client.query<RegistrationRow>('SELECT * FROM registrations WHERE id = $1 FOR UPDATE', [registrationId]);
    if (!rows[0]) throw new NotFoundError('Registration not found.');
    return cancelLockedRegistration(client, rows[0], staff);
  });
}
