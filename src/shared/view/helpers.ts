// Helpers available in every template as `h`.
import * as time from '../lib/time';
import { icon } from './icons';
import { AUDIT_ACTIONS, describeAudit } from '../audit/audit';
import type { EventStatus, EventView, RegistrationStatus, Role, Tone } from '../types';

export const REG_STATUS: Record<RegistrationStatus, { label: string; tone: Tone; icon: string }> = {
  confirmed: { label: 'Confirmed', tone: 'info', icon: 'checkCircle' },
  checked_in: { label: 'Checked in', tone: 'success', icon: 'check' },
  waitlisted: { label: 'Waitlisted', tone: 'warning', icon: 'hourglass' },
  cancelled: { label: 'Cancelled', tone: 'neutral', icon: 'ban' },
};

export const EVENT_STATUS: Record<EventStatus, { label: string; tone: Tone }> = {
  draft: { label: 'Draft', tone: 'neutral' },
  published: { label: 'Published', tone: 'info' },
  closed: { label: 'Closed', tone: 'danger' },
};

export const ROLE: Record<Role, { label: string; tone: Tone }> = {
  organizer: { label: 'Organizer', tone: 'info' },
  door_staff: { label: 'Door staff', tone: 'neutral' },
};

const ENTITIES: Record<string, string> = { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' };
export const esc = (s: unknown): string => String(s ?? '').replace(/[&<>"']/g, (c) => ENTITIES[c]);

export function badge(label: string, tone: Tone | 'teal' = 'neutral', iconName?: string): string {
  const lead = iconName ? icon(iconName, { size: 13 }) : '<span class="badge__dot" aria-hidden="true"></span>';
  return `<span class="badge badge--${tone}">${lead}${esc(label)}</span>`;
}

export function regStatusBadge(status: RegistrationStatus): string {
  const s = REG_STATUS[status];
  return badge(s.label, s.tone, s.icon);
}

export function eventStatusBadge(status: EventStatus): string {
  const s = EVENT_STATUS[status];
  return badge(s.label, s.tone);
}

export function roleBadge(role: Role): string {
  return badge(ROLE[role].label, ROLE[role].tone);
}

/** Availability badge for attendee-facing event cards. */
export function availabilityBadge(event: EventView): string {
  if (event.hasEnded) return badge('Ended', 'neutral');
  if (event.status === 'closed') return badge('Registration closed', 'danger');
  if (event.isFull) return badge('Full', 'danger');
  if (event.spotsLeft <= Math.max(3, Math.ceil(event.capacity * 0.15))) return badge('Few spots left', 'warning');
  return badge('Open', 'success');
}

/** e.g. "12 of 30 spots left" or "Full · 0 of 30 spots left". */
export function spotsText(event: Pick<EventView, 'isFull' | 'spotsLeft' | 'capacity'>): string {
  if (event.isFull) return `Full · 0 of ${event.capacity} spots left`;
  return `${event.spotsLeft} of ${event.capacity} spots left`;
}

export const number = (n: number | null | undefined): string => new Intl.NumberFormat('en-US').format(n ?? 0);

export function initials(name: string): string {
  return String(name || '?')
    .split(/\s+/)
    .filter(Boolean)
    .slice(0, 2)
    .map((w) => w[0].toUpperCase())
    .join('');
}

/** Builds a query string from the current filters plus overrides. */
export function qs(base: Record<string, unknown>, overrides: Record<string, unknown> = {}): string {
  const params = new URLSearchParams();
  for (const [k, v] of Object.entries({ ...base, ...overrides })) {
    if (v !== undefined && v !== null && v !== '') params.set(k, String(v));
  }
  const s = params.toString();
  return s ? `?${s}` : '';
}

export interface Pager {
  total: number;
  page: number;
  perPage: number;
  pages: number;
  from: number;
  to: number;
}

export function pagination(total: number, page: number, perPage: number): Pager {
  const pages = Math.max(1, Math.ceil(total / perPage));
  const current = Math.min(Math.max(1, page), pages);
  return { total, page: current, perPage, pages, from: total ? (current - 1) * perPage + 1 : 0, to: Math.min(total, current * perPage) };
}

export const auditLabel = (action: string): string => (AUDIT_ACTIONS as Record<string, string>)[action] ?? action;

export const viewHelpers = {
  ...time,
  icon,
  esc,
  badge,
  regStatusBadge,
  eventStatusBadge,
  roleBadge,
  availabilityBadge,
  spotsText,
  number,
  initials,
  qs,
  pagination,
  auditLabel,
  auditDescribe: describeAudit,
  AUDIT_ACTIONS,
  REG_STATUS,
  EVENT_STATUS,
  ROLE,
};

export type ViewHelpers = typeof viewHelpers;
