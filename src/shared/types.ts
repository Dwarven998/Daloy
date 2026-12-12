// Domain types shared across services, routes and views.

export type Role = 'organizer' | 'door_staff';
export type EventStatus = 'draft' | 'published' | 'closed';
export type RegistrationStatus = 'confirmed' | 'checked_in' | 'waitlisted' | 'cancelled';
export type EmailKind = 'registration_confirmed' | 'waitlist_joined' | 'waitlist_promoted';
export type Tone = 'success' | 'info' | 'warning' | 'danger' | 'neutral';

/** A staff account as exposed to the app (never includes the password hash). */
export interface StaffUser {
  id: number;
  name: string;
  username: string;
  role: Role;
  is_active: boolean;
  last_login_at: Date | null;
  created_at: Date;
  updated_at: Date;
  checkins_count?: number;
}

export interface StaffUserRow extends StaffUser {
  password_hash: string;
}

export interface EventRow {
  id: number;
  title: string;
  description: string;
  venue: string;
  starts_at: Date;
  ends_at: Date;
  capacity: number;
  status: EventStatus;
  ticket_prefix: string;
  created_by: number | null;
  updated_by: number | null;
  created_at: Date;
  updated_at: Date;
}

/** Event row joined with live registration counts. */
export interface EventWithCounts extends EventRow {
  confirmed_count: number;
  checked_in_count: number;
  waitlisted_count: number;
  cancelled_count: number;
  active_count: number;
  created_by_name?: string | null;
  updated_by_name?: string | null;
}

/** Event with derived, display-ready fields. */
export interface EventView extends EventWithCounts {
  spotsLeft: number;
  isFull: boolean;
  hasEnded: boolean;
  hasStarted: boolean;
  isEventDay: boolean;
  isLive: boolean;
  registrationOpen: boolean;
  noShowCount: number | null;
  fillPercent: number;
  checkInPercent: number;
  formDate: string;
  formStart: string;
  formEnd: string;
}

export interface RegistrationRow {
  id: number;
  event_id: number;
  full_name: string;
  email: string;
  mobile: string;
  ticket_code: string;
  access_token: string;
  status: RegistrationStatus;
  registered_at: Date;
  waitlisted_at: Date | null;
  promoted_at: Date | null;
  promoted_by: number | null;
  checked_in_at: Date | null;
  checked_in_by: number | null;
  cancelled_at: Date | null;
  cancelled_by: number | null;
  cancelled_by_attendee: boolean;
  last_undo_at: Date | null;
  last_undo_by: number | null;
  checked_in_by_name?: string | null;
}

/** Registration joined with its event (ticket page, registration detail). */
export interface RegistrationWithEvent extends RegistrationRow {
  event_title: string;
  event_venue: string;
  event_starts_at: Date;
  event_ends_at: Date;
  event_status: EventStatus;
  event_capacity: number;
  position?: number | null;
}

export interface AuditLogRow {
  id: number;
  staff_user_id: number | null;
  actor_label: string;
  action: string;
  target_type: string;
  target_id: string;
  event_id: number | null;
  details: Record<string, unknown>;
  created_at: Date;
  event_title?: string | null;
  staff_name?: string | null;
  staff_role?: Role | null;
}

export interface EmailLogRow {
  id: number;
  registration_id: number;
  kind: EmailKind;
  recipient: string;
  status: 'sent' | 'failed' | 'skipped';
  message_id: string | null;
  preview_url: string | null;
  error: string | null;
  created_at: Date;
}

export type FieldErrors = Record<string, string>;

/** What an attendee or staff form submits (urlencoded body). */
export type FormBody = Record<string, unknown>;
