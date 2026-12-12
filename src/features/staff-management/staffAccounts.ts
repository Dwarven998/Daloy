// Use cases: list, create and edit staff accounts, reset passwords (Organizer only).
import { query, transaction } from '../../shared/db/pool';
import { recordAudit } from '../../shared/audit/audit';
import { AppError, NotFoundError, isUniqueViolation } from '../../shared/lib/errors';
import { hashPassword } from '../../shared/lib/passwords';
import type { StaffInput } from '../../shared/lib/validation';
import type { StaffUser } from '../../shared/types';

const PUBLIC_COLUMNS = 'id, name, username, role, is_active, last_login_at, created_at, updated_at';

export async function listStaff(): Promise<StaffUser[]> {
  const { rows } = await query<StaffUser>(
    `SELECT ${PUBLIC_COLUMNS}, (SELECT count(*)::int FROM registrations r WHERE r.checked_in_by = s.id) AS checkins_count
       FROM staff_users s ORDER BY is_active DESC, role, name`,
  );
  return rows;
}

export async function getStaff(id: number): Promise<StaffUser | null> {
  const { rows } = await query<StaffUser>(`SELECT ${PUBLIC_COLUMNS} FROM staff_users WHERE id = $1`, [id]);
  return rows[0] ?? null;
}

export async function createStaff(actor: StaffUser, values: StaffInput, password: string): Promise<StaffUser> {
  const hash = await hashPassword(password);
  try {
    return await transaction(async (client) => {
      const { rows } = await client.query<StaffUser>(
        `INSERT INTO staff_users (name, username, password_hash, role) VALUES ($1, $2, $3, $4) RETURNING ${PUBLIC_COLUMNS}`,
        [values.name, values.username, hash, values.role],
      );
      await recordAudit(client, {
        staff: actor,
        action: 'staff.created',
        targetType: 'staff_user',
        targetId: rows[0].id,
        details: { username: values.username, role: values.role },
      });
      return rows[0];
    });
  } catch (err) {
    if (isUniqueViolation(err, 'staff_users_username_key')) {
      throw new AppError('That username is already taken.', { fields: { username: 'That username is already taken.' } });
    }
    throw err;
  }
}

/** Updates name, role and active flag. A demoted/deactivated user loses access on their next request. */
export async function updateStaff(actor: StaffUser, id: number, values: Pick<StaffInput, 'name' | 'role' | 'is_active'>): Promise<StaffUser> {
  return transaction(async (client) => {
    const { rows } = await client.query<StaffUser>(`SELECT ${PUBLIC_COLUMNS} FROM staff_users WHERE id = $1 FOR UPDATE`, [id]);
    const current = rows[0];
    if (!current) throw new NotFoundError('Staff account not found.');
    if (id === actor.id && (values.role !== current.role || !values.is_active)) {
      throw new AppError('You cannot change your own role or deactivate your own account.');
    }
    // Never leave the system without an active organizer.
    if (current.role === 'organizer' && current.is_active && (values.role !== 'organizer' || !values.is_active)) {
      const { rows: orgRows } = await client.query<{ n: number }>(
        `SELECT count(*)::int AS n FROM staff_users WHERE role = 'organizer' AND is_active AND id <> $1`,
        [id],
      );
      if (orgRows[0].n === 0) throw new AppError('At least one active organizer account is required.');
    }
    const changes: Record<string, { from: unknown; to: unknown }> = {};
    for (const f of ['name', 'role', 'is_active'] as const) {
      if (current[f] !== values[f]) changes[f] = { from: current[f], to: values[f] };
    }
    if (!Object.keys(changes).length) return current;
    const { rows: updated } = await client.query<StaffUser>(
      `UPDATE staff_users SET name = $2, role = $3, is_active = $4, updated_at = now() WHERE id = $1 RETURNING ${PUBLIC_COLUMNS}`,
      [id, values.name, values.role, values.is_active],
    );
    await recordAudit(client, { staff: actor, action: 'staff.updated', targetType: 'staff_user', targetId: id, details: { username: current.username, changes } });
    return updated[0];
  });
}

export async function resetStaffPassword(actor: StaffUser, id: number, password: string): Promise<void> {
  const hash = await hashPassword(password);
  await transaction(async (client) => {
    const { rows } = await client.query<{ username: string }>(
      'UPDATE staff_users SET password_hash = $2, updated_at = now() WHERE id = $1 RETURNING username',
      [id, hash],
    );
    if (!rows[0]) throw new NotFoundError('Staff account not found.');
    await recordAudit(client, {
      staff: actor,
      action: 'staff.password_reset',
      targetType: 'staff_user',
      targetId: id,
      details: { username: rows[0].username, self: actor.id === id },
    });
  });
}
