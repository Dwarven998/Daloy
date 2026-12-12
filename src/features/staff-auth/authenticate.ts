import { query } from '../../shared/db/pool';
import { recordAudit } from '../../shared/audit/audit';
import { dummyPasswordHash, verifyPassword } from '../../shared/lib/passwords';
import type { StaffUser, StaffUserRow } from '../../shared/types';

/** Returns the staff user on success, or null. Inactive accounts cannot sign in. */
export async function authenticateStaff(username: string, password: string): Promise<StaffUser | null> {
  const { rows } = await query<StaffUserRow>('SELECT * FROM staff_users WHERE lower(username) = $1', [username.trim().toLowerCase()]);
  const row = rows[0];
  // Always run bcrypt so response time doesn't reveal whether the username exists.
  const ok = await verifyPassword(password, row ? row.password_hash : dummyPasswordHash());
  if (!row || !ok || !row.is_active) return null;
  await query('UPDATE staff_users SET last_login_at = now() WHERE id = $1', [row.id]);
  const { password_hash: _hash, ...user } = row;
  await recordAudit(null, { staff: user, action: 'auth.login', targetType: 'staff_user', targetId: user.id });
  return user;
}
