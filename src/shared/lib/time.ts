// All event times are entered and displayed in Cebu local time (Asia/Manila,
// UTC+8, no daylight saving). The database stores absolute instants
// (timestamptz), so conversion only happens at the edges, here.

export const TZ = 'Asia/Manila';
const OFFSET = '+08:00';

export type DateLike = Date | string | number;

const partsFormatter = new Intl.DateTimeFormat('en-CA', {
  timeZone: TZ,
  year: 'numeric',
  month: '2-digit',
  day: '2-digit',
  hour: '2-digit',
  minute: '2-digit',
  second: '2-digit',
  hourCycle: 'h23',
});

function toDate(value: DateLike): Date {
  return value instanceof Date ? value : new Date(value);
}

export interface ManilaParts {
  year: string;
  month: string;
  day: string;
  hour: string;
  minute: string;
  second: string;
}

/** Calendar parts of an instant as seen in Manila (zero-padded strings). */
export function manilaParts(value: DateLike): ManilaParts {
  const out: Record<string, string> = {};
  for (const p of partsFormatter.formatToParts(toDate(value))) {
    if (p.type !== 'literal') out[p.type] = p.value;
  }
  return out as unknown as ManilaParts;
}

/** 'YYYY-MM-DD' of the instant in Manila. */
export function manilaDateKey(value: DateLike): string {
  const p = manilaParts(value);
  return `${p.year}-${p.month}-${p.day}`;
}

/** 'HH:MM' (24h) of the instant in Manila, for <input type="time">. */
export function manilaTimeKey(value: DateLike): string {
  const p = manilaParts(value);
  return `${p.hour}:${p.minute}`;
}

/** Builds an instant from a Manila calendar date ('YYYY-MM-DD') and time ('HH:MM'). */
export function fromManilaLocal(dateStr: string, timeStr: string): Date | null {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(dateStr || '') || !/^\d{2}:\d{2}$/.test(timeStr || '')) return null;
  const d = new Date(`${dateStr}T${timeStr}:00${OFFSET}`);
  if (Number.isNaN(d.getTime())) return null;
  // Reject impossible dates such as 2026-02-31 (JS would roll them over).
  if (manilaDateKey(d) !== dateStr || manilaTimeKey(d) !== timeStr) return null;
  return d;
}

/** Adds whole days to a 'YYYY-MM-DD' key. */
export function addDaysKey(dateKey: string, days: number): string {
  const d = new Date(`${dateKey}T12:00:00${OFFSET}`);
  d.setUTCDate(d.getUTCDate() + days);
  return manilaDateKey(d);
}

const fmt = (options: Intl.DateTimeFormatOptions) => new Intl.DateTimeFormat('en-US', { timeZone: TZ, ...options });
const dateFmt = fmt({ weekday: 'short', month: 'short', day: 'numeric', year: 'numeric' });
const longDateFmt = fmt({ weekday: 'long', month: 'long', day: 'numeric', year: 'numeric' });
const timeFmt = fmt({ hour: 'numeric', minute: '2-digit', hour12: true });
const dateTimeFmt = fmt({ month: 'short', day: 'numeric', year: 'numeric', hour: 'numeric', minute: '2-digit', hour12: true });
const monthFmt = fmt({ month: 'short' });
const dayFmt = fmt({ day: 'numeric' });
const weekdayFmt = fmt({ weekday: 'short' });
const shortDateFmt = fmt({ month: 'short', day: 'numeric' });

type Maybe = DateLike | null | undefined;

export const formatDate = (v: Maybe): string => (v ? dateFmt.format(toDate(v)) : '');
export const formatLongDate = (v: Maybe): string => (v ? longDateFmt.format(toDate(v)) : '');
/** 12-hour time with AM/PM, e.g. "9:00 AM". */
export const formatTime = (v: Maybe): string => (v ? timeFmt.format(toDate(v)) : '');
export const formatDateTime = (v: Maybe): string => (v ? dateTimeFmt.format(toDate(v)) : '');
export const formatShortDate = (v: Maybe): string => (v ? shortDateFmt.format(toDate(v)) : '');
export const formatTimeRange = (start: DateLike, end: DateLike): string => `${formatTime(start)} – ${formatTime(end)}`;

/** 'YYYY-MM-DD HH:MM:SS' in Manila time — a format Excel parses as a date-time. */
export function formatCsvDateTime(v: Maybe): string {
  if (!v) return '';
  // Sortable date + 12-hour time, e.g. 2026-12-11 9:05 PM (Excel parses it as a date-time).
  const p = manilaParts(v);
  const h24 = Number(p.hour);
  const h12 = h24 % 12 === 0 ? 12 : h24 % 12;
  return `${p.year}-${p.month}-${p.day} ${h12}:${p.minute} ${h24 < 12 ? 'AM' : 'PM'}`;
}

export function dateBadge(v: DateLike): { month: string; day: string; weekday: string } {
  const d = toDate(v);
  return { month: monthFmt.format(d).toUpperCase(), day: dayFmt.format(d), weekday: weekdayFmt.format(d) };
}

/** Human "time ago" for activity feeds. */
export function timeAgo(v: DateLike, now: Date = new Date()): string {
  const seconds = Math.round((now.getTime() - toDate(v).getTime()) / 1000);
  if (seconds < 45) return 'just now';
  const minutes = Math.round(seconds / 60);
  if (minutes < 60) return `${minutes} min ago`;
  const hours = Math.round(minutes / 60);
  if (hours < 24) return `${hours} hr${hours === 1 ? '' : 's'} ago`;
  const days = Math.round(hours / 24);
  if (days < 7) return `${days} day${days === 1 ? '' : 's'} ago`;
  return formatDate(v);
}
