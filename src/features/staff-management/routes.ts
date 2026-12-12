import { Router, type Request } from 'express';
import { currentUser, organizerOnly } from '../../shared/http/guards';
import { body, field, flashOnError, param } from '../../shared/http/forms';
import { NotFoundError, isAppError } from '../../shared/lib/errors';
import { validatePassword, validateStaff } from '../../shared/lib/validation';
import type { StaffUser } from '../../shared/types';
import { createStaff, getStaff, listStaff, resetStaffPassword, updateStaff } from './staffAccounts';

const VIEWS = 'features/staff-management/views';
const STAFF = { layout: 'staff' as const };

async function loadMember(req: Request): Promise<StaffUser> {
  const id = param(req, 'id');
  const member = /^\d+$/.test(id) ? await getStaff(Number(id)) : null;
  if (!member) throw new NotFoundError('Staff account not found.');
  return member;
}

/** Mounted at /staff/team — Organizer only. */
export function staffManagementRoutes(): Router {
  const router = Router();
  router.use(organizerOnly);

  router.get('/', async (req, res) => {
    res.renderPage(`${VIEWS}/index`, { title: 'Staff', members: await listStaff() }, STAFF);
  });

  router.get('/new', (req, res) => {
    res.renderPage(`${VIEWS}/form`, { title: 'Add staff member', member: null, values: { role: 'door_staff' }, errors: {} }, STAFF);
  });

  router.post('/', async (req, res) => {
    const { values, errors } = validateStaff(body(req), { isNew: true });
    const rerender = (errs: Record<string, string>) =>
      res.status(422).renderPage(`${VIEWS}/form`, { title: 'Add staff member', member: null, values, errors: errs }, STAFF);
    if (Object.keys(errors).length) return rerender(errors);
    try {
      const member = await createStaff(currentUser(req), values, field(req, 'password'));
      req.flash('success', `Account @${member.username} created. Share the password with them securely.`);
    } catch (err) {
      if (isAppError(err) && err.fields) return rerender(err.fields);
      throw err;
    }
    res.redirect(303, '/staff/team');
  });

  router.get('/:id/edit', async (req, res) => {
    const member = await loadMember(req);
    res.renderPage(`${VIEWS}/form`, { title: `Edit ${member.name}`, member, values: member, errors: {} }, STAFF);
  });

  router.post(
    '/:id',
    flashOnError(
      (req) => `/staff/team/${param(req, 'id')}/edit`,
      async (req, res) => {
        const member = await loadMember(req);
        // Unchecked checkbox => field absent => inactive.
        const { values, errors } = validateStaff({ ...body(req), is_active: field(req, 'is_active') || 'false' }, { isNew: false });
        if (Object.keys(errors).length) {
          return res.status(422).renderPage(`${VIEWS}/form`, { title: `Edit ${member.name}`, member, values: { ...member, ...values }, errors }, STAFF);
        }
        await updateStaff(currentUser(req), member.id, values);
        req.flash('success', `Saved changes to @${member.username}.`);
        res.redirect(303, '/staff/team');
      },
    ),
  );

  router.post(
    '/:id/password',
    flashOnError(
      (req) => `/staff/team/${param(req, 'id')}/edit`,
      async (req, res) => {
        const member = await loadMember(req);
        const errors = validatePassword(field(req, 'password'));
        if (Object.keys(errors).length) {
          return res.status(422).renderPage(`${VIEWS}/form`, { title: `Edit ${member.name}`, member, values: member, errors }, STAFF);
        }
        await resetStaffPassword(currentUser(req), member.id, field(req, 'password'));
        req.flash('success', `Password reset for @${member.username}.`);
        res.redirect(303, '/staff/team');
      },
    ),
  );

  return router;
}
