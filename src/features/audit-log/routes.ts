import { Router } from 'express';
import { query } from '../../shared/db/pool';
import { organizerOnly } from '../../shared/http/guards';
import { pageNumber, queryString } from '../../shared/http/forms';
import { isAuditAction } from '../../shared/audit/audit';
import { listEventOptions } from '../../shared/events/eventReadModel';
import { pagination } from '../../shared/view/helpers';
import type { AuditLogRow } from '../../shared/types';

async function listAuditLog(filters: { action: string; eventId: string }, page: number, perPage: number): Promise<{ rows: AuditLogRow[]; total: number }> {
  const where: string[] = [];
  const params: unknown[] = [];
  if (filters.action) {
    params.push(filters.action);
    where.push(`a.action = $${params.length}`);
  }
  if (filters.eventId) {
    params.push(filters.eventId);
    where.push(`a.event_id = $${params.length}`);
  }
  const whereSql = where.length ? `WHERE ${where.join(' AND ')}` : '';
  const { rows: countRows } = await query<{ n: number }>(`SELECT count(*)::int AS n FROM audit_logs a ${whereSql}`, params);
  const listParams = [...params, perPage, (page - 1) * perPage];
  const { rows } = await query<AuditLogRow>(
    `SELECT a.*, e.title AS event_title, s.name AS staff_name, s.role AS staff_role
       FROM audit_logs a
       LEFT JOIN events e ON e.id = a.event_id
       LEFT JOIN staff_users s ON s.id = a.staff_user_id
       ${whereSql}
      ORDER BY a.created_at DESC, a.id DESC
      LIMIT $${listParams.length - 1} OFFSET $${listParams.length}`,
    listParams,
  );
  return { rows, total: countRows[0].n };
}

/** Mounted at /staff/audit — Organizer only. */
export function auditLogRoutes(): Router {
  const router = Router();
  router.get('/', organizerOnly, async (req, res) => {
    const action = queryString(req, 'action');
    const event = queryString(req, 'event');
    const filters = { action: isAuditAction(action) ? action : '', event: /^\d+$/.test(event) ? event : '' };
    const page = pageNumber(req);
    const perPage = 25;
    const [{ rows, total }, events] = await Promise.all([listAuditLog({ action: filters.action, eventId: filters.event }, page, perPage), listEventOptions()]);
    res.renderPage(
      'features/audit-log/views/audit',
      { title: 'Audit log', entries: rows, filters, events, pager: pagination(total, page, perPage) },
      { layout: 'staff' },
    );
  });
  return router;
}
