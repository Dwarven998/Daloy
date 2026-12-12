// Server-side validation. Each validator returns { values, errors } where
// errors maps a field name to a human-readable message shown next to that field.
import { fromManilaLocal } from './time';
import type { EventStatus, FieldErrors, FormBody, Role } from '../types';

const EMAIL_RE = /^[^\s@<>()[\]\\,;:"]+@[^\s@<>()[\]\\,;:"]+\.[A-Za-z]{2,}$/;
const MOBILE_RE = /^09\d{9}$/;

const str = (v: unknown): string => (typeof v === 'string' ? v : v == null ? '' : String(v));
const clean = (v: unknown): string => str(v).trim().replace(/\s+/g, ' ');

export function isValidEmail(email: string): boolean {
  if (!email || email.length > 254 || !EMAIL_RE.test(email)) return false;
  const [local, domain] = email.split('@');
  if (local.length > 64 || domain.includes('..') || domain.startsWith('.') || domain.startsWith('-')) return false;
  return true;
}

/** Accepts "0917 123 4567" / "0917-123-4567" and returns "09171234567". */
/**
 * Accepts common ways of typing a PH mobile number (spaces, dashes, dots,
 * brackets, +63 / 63 country code) and returns the 11-digit 09XXXXXXXXX form.
 * Anything else is returned with separators stripped, for validation to reject.
 */
export function normalizeMobile(raw: unknown): string {
  const compact = str(raw).trim().replace(/[\s().-]/g, '');
  const intl = /^\+?63(9\d{9})$/.exec(compact);
  return intl ? `0${intl[1]}` : compact;
}

export interface RegistrationInput {
  full_name: string;
  email: string;
  mobile: string;
}

export function validateRegistration(body: FormBody = {}): { values: RegistrationInput; errors: FieldErrors } {
  const values: RegistrationInput = {
    full_name: clean(body.full_name),
    email: str(body.email).trim().toLowerCase(),
    mobile: normalizeMobile(body.mobile),
  };
  const errors: FieldErrors = {};

  if (!values.full_name) errors.full_name = 'Full name is required.';
  else if (values.full_name.length < 2) errors.full_name = 'Full name must be at least 2 characters.';
  else if (values.full_name.length > 100) errors.full_name = 'Full name must be 100 characters or fewer.';
  else if (!/\p{L}/u.test(values.full_name)) errors.full_name = 'Full name must contain letters.';

  if (!values.email) errors.email = 'Email address is required.';
  else if (!isValidEmail(values.email)) errors.email = 'Enter a valid email address, like juan@example.com.';

  if (!values.mobile) errors.mobile = 'Mobile number is required.';
  else if (!/^\d+$/.test(values.mobile)) errors.mobile = 'Mobile number can only contain digits.';
  else if (values.mobile.length !== 11) errors.mobile = `Mobile number must be exactly 11 digits (you entered ${values.mobile.length}).`;
  else if (!MOBILE_RE.test(values.mobile)) errors.mobile = 'Mobile number must start with 09, like 09171234567.';

  return { values, errors };
}

export const EVENT_STATUSES: EventStatus[] = ['draft', 'published', 'closed'];

export interface EventFormValues {
  title: string;
  description: string;
  venue: string;
  date: string;
  start_time: string;
  end_time: string;
  capacity: string;
  status: string;
}

export interface EventInput {
  title: string;
  description: string;
  venue: string;
  starts_at: Date;
  ends_at: Date;
  capacity: number;
  status: EventStatus;
}

export function validateEvent(
  body: FormBody = {},
  { now = new Date(), isNew = true, originalStartsAt = null }: { now?: Date; isNew?: boolean; originalStartsAt?: Date | null } = {},
): { values: EventFormValues; errors: FieldErrors; data: EventInput } {
  const values: EventFormValues = {
    title: clean(body.title),
    description: str(body.description).trim().replace(/\r\n/g, '\n'),
    venue: clean(body.venue),
    date: str(body.date).trim(),
    start_time: str(body.start_time).trim(),
    end_time: str(body.end_time).trim(),
    capacity: str(body.capacity).trim(),
    status: str(body.status).trim() || 'draft',
  };
  const errors: FieldErrors = {};

  if (!values.title) errors.title = 'Title is required.';
  else if (values.title.length < 3 || values.title.length > 120) errors.title = 'Title must be 3–120 characters.';

  if (values.description.length > 4000) errors.description = 'Description must be 4,000 characters or fewer.';

  if (!values.venue) errors.venue = 'Venue is required.';
  else if (values.venue.length < 3 || values.venue.length > 160) errors.venue = 'Venue must be 3–160 characters.';

  if (!values.date) errors.date = 'Date is required.';
  if (!values.start_time) errors.start_time = 'Start time is required.';
  if (!values.end_time) errors.end_time = 'End time is required.';

  let startsAt: Date | null = null;
  let endsAt: Date | null = null;
  if (values.date && values.start_time) {
    startsAt = fromManilaLocal(values.date, values.start_time);
    if (!startsAt) errors.date = 'Enter a valid date and start time.';
  }
  if (values.date && values.end_time) {
    endsAt = fromManilaLocal(values.date, values.end_time);
    if (!endsAt) errors.end_time = 'Enter a valid end time.';
  }
  if (startsAt && endsAt && endsAt <= startsAt) {
    errors.end_time = 'End time must be after the start time.';
  }
  // New events must be in the future; edits may keep an existing past date.
  const startChanged = !originalStartsAt || !startsAt || startsAt.getTime() !== new Date(originalStartsAt).getTime();
  if (endsAt && !errors.end_time && endsAt <= now && (isNew || startChanged)) {
    errors.date = 'The event must end in the future.';
  }

  let capacity = 0;
  if (!values.capacity) errors.capacity = 'Capacity is required.';
  else if (!/^\d+$/.test(values.capacity)) errors.capacity = 'Capacity must be a whole number.';
  else {
    capacity = Number(values.capacity);
    if (capacity < 1) errors.capacity = 'Capacity must be at least 1.';
    else if (capacity > 100000) errors.capacity = 'Capacity must be 100,000 or less.';
  }

  if (!EVENT_STATUSES.includes(values.status as EventStatus)) errors.status = 'Choose Draft, Published, or Closed.';

  return {
    values,
    errors,
    // Only meaningful when errors is empty.
    data: {
      title: values.title,
      description: values.description,
      venue: values.venue,
      starts_at: startsAt as Date,
      ends_at: endsAt as Date,
      capacity,
      status: values.status as EventStatus,
    },
  };
}

export const ROLES: Role[] = ['organizer', 'door_staff'];

export function validatePassword(password: unknown, field = 'password'): FieldErrors {
  const p = str(password);
  if (!p) return { [field]: 'Password is required.' };
  if (p.length < 10) return { [field]: 'Password must be at least 10 characters.' };
  if (p.length > 128) return { [field]: 'Password must be 128 characters or fewer.' };
  if (!/[A-Za-z]/.test(p) || !/\d/.test(p)) return { [field]: 'Password must include letters and numbers.' };
  return {};
}

export interface StaffInput {
  name: string;
  username: string;
  role: Role;
  is_active: boolean;
}

export function validateStaff(body: FormBody = {}, { isNew = true }: { isNew?: boolean } = {}): { values: StaffInput; errors: FieldErrors } {
  const values: StaffInput = {
    name: clean(body.name),
    username: str(body.username).trim().toLowerCase(),
    role: str(body.role).trim() as Role,
    is_active: body.is_active === undefined ? true : ['1', 'true', 'on'].includes(str(body.is_active)),
  };
  const errors: FieldErrors = {};
  if (!values.name || values.name.length < 2 || values.name.length > 80) errors.name = 'Name must be 2–80 characters.';
  if (isNew) {
    if (!/^[a-z0-9._-]{3,32}$/.test(values.username)) {
      errors.username = 'Username must be 3–32 characters: lowercase letters, numbers, dot, dash or underscore.';
    }
    Object.assign(errors, validatePassword(body.password));
  }
  if (!ROLES.includes(values.role)) errors.role = 'Choose Organizer or Door staff.';
  return { values, errors };
}
