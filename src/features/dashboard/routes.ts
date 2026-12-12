import { Router } from 'express';
import { organizerOnly } from '../../shared/http/guards';
import { getOverview, recentActivity } from './dashboardQueries';

export function dashboardRoutes(): Router {
  const router = Router();

  // Door staff land on the check-in screen instead.
  router.get('/', (req, res, next) => {
    if (req.user?.role === 'door_staff') return res.redirect('/staff/check-in');
    next();
  });

  router.get('/', organizerOnly, async (req, res) => {
    const [overview, activity] = await Promise.all([getOverview(), recentActivity(8)]);
    res.renderPage('features/dashboard/views/overview', { title: 'Overview', overview, activity }, { layout: 'staff' });
  });

  return router;
}
