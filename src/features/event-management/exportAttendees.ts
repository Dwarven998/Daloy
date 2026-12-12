// Use case: export one event's attendee list as an Excel-friendly CSV.
import { toCsv, excelText } from '../../shared/lib/csv';
import { formatCsvDateTime, formatDate } from '../../shared/lib/time';
import { REG_STATUS } from '../../shared/view/helpers';
import type { EventView } from '../../shared/types';
import { listAttendees } from './eventQueries';

export async function exportAttendeesCsv(event: EventView): Promise<{ filename: string; csv: string }> {
  const rows = await listAttendees(event.id);
  const csv = toCsv(
    ['Full name', 'Email', 'Mobile', 'Ticket code', 'Status', 'Registered at (Cebu time)', 'Checked in at (Cebu time)', 'Checked in by', 'Waitlisted at', 'Cancelled at'],
    rows.map((r) => [
      r.full_name,
      r.email,
      excelText(r.mobile), // keeps the leading 0 in Excel
      r.ticket_code,
      REG_STATUS[r.status].label,
      formatCsvDateTime(r.registered_at),
      formatCsvDateTime(r.checked_in_at),
      r.checked_in_by_name ?? '',
      formatCsvDateTime(r.waitlisted_at),
      formatCsvDateTime(r.cancelled_at),
    ]),
  );
  const slug = event.title.toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '').slice(0, 50) || 'event';
  const day = formatDate(event.starts_at).replace(/[^A-Za-z0-9]+/g, '-');
  return { filename: `${slug}-attendees-${day}.csv`, csv };
}
