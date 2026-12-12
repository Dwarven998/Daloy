import { Router } from 'express';
import { query, transaction } from '../../shared/db/pool';
import { currentUser } from '../../shared/http/guards';
import { field } from '../../shared/http/forms';
import { recordAudit } from '../../shared/audit/audit';
import { hashPassword, verifyPassword } from '../../shared/lib/passwords';
import { validatePassword } from '../../shared/lib/validation';
import type { FieldErrors, StaffUser } from '../../shared/types';

const VIEW = 'features/account-settings/views/settings';

/** Use case: a staff member changes their own password (both roles). */
async function changeOwnPassword(user: StaffUser, currentPassword: string, newPassword: string): Promise<FieldErrors | null> {
  const { rows } = await query<{ password_hash: string }>('SELECT password_hash FROM staff_users WHERE id = $1', [user.id]);
  if (!rows[0] || !(await verifyPassword(currentPassword, rows[0].password_hash))) {
    return { current_password: 'Current password is incorrect.' };
  }
  const hash = await hashPassword(newPassword);
  await transaction(async (client) => {
    await client.query('UPDATE staff_users SET password_hash = $2, updated_at = now() WHERE id = $1', [user.id, hash]);
    await recordAudit(client, { staff: user, action: 'staff.password_reset', targetType: 'staff_user', targetId: user.id, details: { username: user.username, self: true } });
  });
  return null;
}

/** Mounted at /staff/settings — any signed-in staff member. */
export function accountSettingsRoutes(): Router {
  const router = Router();

  router.get('/', (req, res) => {
    res.renderPage(VIEW, { title: 'Settings', errors: {} }, { layout: 'staff' });
  });

  router.post('/password', async (req, res) => {
    const errors: FieldErrors = { ...validatePassword(field(req, 'new_password'), 'new_password') };
    if (!errors.new_password && field(req, 'new_password') !== field(req, 'confirm_password')) {
      errors.confirm_password = 'The new passwords do not match.';
    }
    if (!field(req, 'current_password')) errors.current_password = 'Enter your current password.';
    if (!Object.keys(errors).length) {
      const failed = await changeOwnPassword(currentUser(req), field(req, 'current_password'), field(req, 'new_password'));
      if (failed) Object.assign(errors, failed);
    }
    if (Object.keys(errors).length) return res.status(422).renderPage(VIEW, { title: 'Settings', errors }, { layout: 'staff' });
    req.flash('success', 'Your password has been changed.');
    res.redirect(303, '/staff/settings');
  });

  return router;
}
