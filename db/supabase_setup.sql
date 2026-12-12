-- EventPass: complete database setup. Paste into Supabase > SQL Editor and click Run.
-- Run once, on an empty database. It is all-or-nothing: any error undoes everything.
-- Same SQL as db/migrations/001 and 002; `npm run migrate` afterwards reports "up to date".
BEGIN;

-- Records which migrations have been applied.
CREATE TABLE schema_migrations (
  filename   text PRIMARY KEY,
  applied_at timestamptz NOT NULL DEFAULT now()
);

-- 001_initial_schema.sql
-- Core schema for the Event Registration & QR Check-in system.
-- All timestamps are stored as timestamptz (an absolute instant) and are
-- displayed in Asia/Manila (UTC+8) by the application.

-- ---------------------------------------------------------------------------
-- Staff users (Organizer / Door staff)
-- ---------------------------------------------------------------------------
CREATE TABLE staff_users (
  id             serial PRIMARY KEY,
  name           text        NOT NULL CHECK (char_length(name) BETWEEN 2 AND 80),
  username       text        NOT NULL CHECK (username ~ '^[a-z0-9._-]{3,32}$'),
  password_hash  text        NOT NULL,
  role           text        NOT NULL CHECK (role IN ('organizer', 'door_staff')),
  is_active      boolean     NOT NULL DEFAULT true,
  last_login_at  timestamptz,
  created_at     timestamptz NOT NULL DEFAULT now(),
  updated_at     timestamptz NOT NULL DEFAULT now()
);
CREATE UNIQUE INDEX staff_users_username_key ON staff_users (lower(username));

-- ---------------------------------------------------------------------------
-- Events
-- ---------------------------------------------------------------------------
CREATE TABLE events (
  id             serial PRIMARY KEY,
  title          text        NOT NULL CHECK (char_length(title) BETWEEN 3 AND 120),
  description    text        NOT NULL DEFAULT '' CHECK (char_length(description) <= 4000),
  venue          text        NOT NULL CHECK (char_length(venue) BETWEEN 3 AND 160),
  starts_at      timestamptz NOT NULL,
  ends_at        timestamptz NOT NULL,
  capacity       integer     NOT NULL CHECK (capacity BETWEEN 1 AND 100000),
  status         text        NOT NULL DEFAULT 'draft' CHECK (status IN ('draft', 'published', 'closed')),
  ticket_prefix  text        NOT NULL CHECK (ticket_prefix ~ '^[A-Z]{2,4}$'),
  created_by     integer     REFERENCES staff_users (id) ON DELETE SET NULL,
  updated_by     integer     REFERENCES staff_users (id) ON DELETE SET NULL,
  created_at     timestamptz NOT NULL DEFAULT now(),
  updated_at     timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT events_end_after_start CHECK (ends_at > starts_at)
);
CREATE INDEX events_status_starts_idx ON events (status, starts_at);

-- ---------------------------------------------------------------------------
-- Registrations (one row per ticket)
--   confirmed  -> counts toward capacity, can be checked in
--   checked_in -> counts toward capacity, already used
--   waitlisted -> does NOT count toward capacity, not a valid ticket
--   cancelled  -> does NOT count toward capacity, never valid again
-- ---------------------------------------------------------------------------
CREATE TABLE registrations (
  id                     bigserial   PRIMARY KEY,
  event_id               integer     NOT NULL REFERENCES events (id) ON DELETE RESTRICT,
  full_name              text        NOT NULL CHECK (char_length(full_name) BETWEEN 2 AND 100),
  email                  text        NOT NULL CHECK (char_length(email) <= 254),
  mobile                 text        NOT NULL CHECK (mobile ~ '^09[0-9]{9}$'),
  ticket_code            text        NOT NULL,
  access_token           text        NOT NULL,
  status                 text        NOT NULL CHECK (status IN ('confirmed', 'checked_in', 'waitlisted', 'cancelled')),
  registered_at          timestamptz NOT NULL DEFAULT now(),
  waitlisted_at          timestamptz,
  promoted_at            timestamptz,
  promoted_by            integer     REFERENCES staff_users (id) ON DELETE SET NULL,
  checked_in_at          timestamptz,
  checked_in_by          integer     REFERENCES staff_users (id) ON DELETE SET NULL,
  cancelled_at           timestamptz,
  cancelled_by           integer     REFERENCES staff_users (id) ON DELETE SET NULL,
  cancelled_by_attendee  boolean     NOT NULL DEFAULT false,
  last_undo_at           timestamptz,
  last_undo_by           integer     REFERENCES staff_users (id) ON DELETE SET NULL,
  CONSTRAINT registrations_ticket_code_key  UNIQUE (ticket_code),
  CONSTRAINT registrations_access_token_key UNIQUE (access_token),
  -- A row is checked in exactly when it has a check-in time.
  CONSTRAINT registrations_checkin_consistent CHECK ((status = 'checked_in') = (checked_in_at IS NOT NULL)),
  CONSTRAINT registrations_cancel_consistent  CHECK (status <> 'cancelled' OR cancelled_at IS NOT NULL),
  CONSTRAINT registrations_waitlist_consistent CHECK (status <> 'waitlisted' OR waitlisted_at IS NOT NULL)
);
-- One active (non-cancelled) registration per email per event.
-- Cancelled rows are excluded, so a cancelled attendee can register again.
CREATE UNIQUE INDEX registrations_one_active_per_email
  ON registrations (event_id, lower(email))
  WHERE status <> 'cancelled';
CREATE INDEX registrations_event_status_idx ON registrations (event_id, status);
CREATE INDEX registrations_waitlist_order_idx
  ON registrations (event_id, waitlisted_at, id)
  WHERE status = 'waitlisted';
CREATE INDEX registrations_registered_at_idx ON registrations (registered_at);

-- ---------------------------------------------------------------------------
-- Audit log
-- staff_user_id is NULL when the actor is an attendee (self-cancellation).
-- ---------------------------------------------------------------------------
CREATE TABLE audit_logs (
  id             bigserial   PRIMARY KEY,
  staff_user_id  integer     REFERENCES staff_users (id) ON DELETE SET NULL,
  actor_label    text        NOT NULL,
  action         text        NOT NULL,
  target_type    text        NOT NULL,
  target_id      text        NOT NULL,
  event_id       integer     REFERENCES events (id) ON DELETE SET NULL,
  details        jsonb       NOT NULL DEFAULT '{}'::jsonb,
  created_at     timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX audit_logs_created_idx ON audit_logs (created_at DESC, id DESC);
CREATE INDEX audit_logs_action_idx  ON audit_logs (action);
CREATE INDEX audit_logs_event_idx   ON audit_logs (event_id);

-- ---------------------------------------------------------------------------
-- Email delivery log (so the UI never claims an email was sent when it failed)
-- ---------------------------------------------------------------------------
CREATE TABLE email_logs (
  id               bigserial   PRIMARY KEY,
  registration_id  bigint      REFERENCES registrations (id) ON DELETE CASCADE,
  kind             text        NOT NULL CHECK (kind IN ('registration_confirmed', 'waitlist_joined', 'waitlist_promoted')),
  recipient        text        NOT NULL,
  status           text        NOT NULL CHECK (status IN ('sent', 'failed', 'skipped')),
  message_id       text,
  preview_url      text,
  error            text,
  created_at       timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX email_logs_registration_idx ON email_logs (registration_id, created_at DESC);

-- ---------------------------------------------------------------------------
-- Session store (connect-pg-simple)
-- ---------------------------------------------------------------------------
CREATE TABLE "session" (
  "sid"    varchar      NOT NULL COLLATE "default" PRIMARY KEY,
  "sess"   json         NOT NULL,
  "expire" timestamp(6) NOT NULL
);
CREATE INDEX "IDX_session_expire" ON "session" ("expire");

-- Supabase publishes tables in "public" through its own web API. This app never
-- uses that API, so block it: RLS is enabled with no policies, and the API
-- roles lose their grants. The app connects as the table owner, which RLS does
-- not restrict. On other Postgres hosts the API roles don't exist and the
-- REVOKE step is skipped.
ALTER TABLE staff_users       ENABLE ROW LEVEL SECURITY;
ALTER TABLE events            ENABLE ROW LEVEL SECURITY;
ALTER TABLE registrations     ENABLE ROW LEVEL SECURITY;
ALTER TABLE audit_logs        ENABLE ROW LEVEL SECURITY;
ALTER TABLE email_logs        ENABLE ROW LEVEL SECURITY;
ALTER TABLE "session"         ENABLE ROW LEVEL SECURITY;
ALTER TABLE schema_migrations ENABLE ROW LEVEL SECURITY;

DO $$
DECLARE
  api_role text;
BEGIN
  FOREACH api_role IN ARRAY ARRAY['anon', 'authenticated'] LOOP
    IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = api_role) THEN
      EXECUTE format(
        'REVOKE ALL ON staff_users, events, registrations, audit_logs, email_logs, "session", schema_migrations FROM %I',
        api_role);
    END IF;
  END LOOP;
END $$;

INSERT INTO schema_migrations (filename) VALUES
  ('001_initial_schema.sql'),
  ('002_lock_down_data_api.sql');

COMMIT;
