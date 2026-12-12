# EventPass — Event Registration & QR Check-in

## 1. Project Overview

**EventPass** is a web app for running free community events in Cebu. Attendees browse events, register, and get a QR ticket. Staff at the door scan tickets with a phone or laptop camera.

**Core capabilities**

- Public event listing and event details with live spot counts ("12 of 30 spots left")
- Registration with server-side validation, duplicate protection and capacity re-checks
- Private ticket page with a QR code, a downloadable QR PNG and print support
- Ticket lookup by ticket code + email or mobile
- Self-service cancellation
- Waitlist with real queue positions; organizers promote the first person in line
- Staff console with two roles, Organizer and Door staff
- Event management: Draft / Published / Closed
- Attendee lists, CSV export, dashboard, audit log
- Check-in by camera (html5-qrcode) or manual entry, with large colour + text + icon results, a live counter and undo
- Protection against races on the last spot and on double scans
- Signed ticket codes and rate limiting
- Email confirmations through a sandbox inbox (Ethereal)

## 2. Development Status

| | |
|---|---|
| Current implementation level | **Level 3**: every Level 1, 2 and 3 requirement is implemented |
| Highest fully completed level | **Level 2**: all Level 2 checks pass. Level 1 has one check that is waiting on a test with a real phone (see below). |
| Live sites | https://daloy-ecru.vercel.app (Vercel) and https://eventpass-hl0i.onrender.com (Render), sharing one Supabase database |
| Acceptance checks **passed** | **39** of 42 |
| Acceptance checks **failed** | **0** |
| Acceptance checks **not yet tested** | **3**: scanning with a phone's QR app, scanning a physical phone with the camera, camera on the deployed site |

**Level 3 is not complete** until the camera is tested on a real phone using the deployed site.

## 3. Technology Stack

| Area | Technology |
|---|---|
| Language | TypeScript 6 (server, scripts, tests and browser scripts) |
| Frontend | Server-rendered EJS 7 views; plain CSS design system (`public/css/app.css`); small TypeScript browser modules (`src/**/client/*.ts` compiled to `public/js`) |
| Backend | Node.js 24, Express 5, organized as vertical slices (`src/features/*`) |
| Database | PostgreSQL 14+ (developed on 18.6) |
| ORM | None. Raw **parameterized** SQL through `pg`, wrapped in small `query` / `transaction` helpers |
| Authentication | `express-session` with a Postgres session store (`connect-pg-simple`); `bcryptjs` hashing (12 rounds); CSRF tokens on all forms |
| QR generation | `qrcode` (inline SVG on the ticket page, PNG for download and email) |
| QR scanning | `html5-qrcode` 2.3.9, served from our own origin |
| Email | `nodemailer`: Ethereal sandbox (default), any SMTP server, an in-memory capture transport (tests), or disabled |
| Security | `helmet` (strict CSP: `script-src 'self'`), `express-rate-limit`, HMAC-signed ticket codes |
| Fonts | Inter and Poppins, self-hosted from `@fontsource` packages |
| Deployment | Vercel (serverless function in `api/index.ts`) and Render (`render.yaml`), with Supabase Postgres |
| Tests | `node:test` run via `tsx`, plus `supertest` |

## 4. Prerequisites

- **Node.js 20.19+** (developed on 24.11)
- **npm 10+**
- **PostgreSQL 14+** running locally, or a hosted Postgres URL
- A modern browser. Camera scanning needs **HTTPS or `localhost`**.

## 5. Installation and Setup

```bash
# 1. Clone the repository
git clone <your-repo-url> eventpass
# 2. Navigate to the project
cd eventpass
# 3. Install dependencies (postinstall copies the scanner library and fonts into public/vendor)
npm install
# 4. Configure environment variables
cp .env.example .env        # then edit .env: DATABASE_URL password, SESSION_SECRET, TICKET_HMAC_SECRET
# 5. Create the databases (app + test) named in DATABASE_URL / TEST_DATABASE_URL
npm run db:create
# 6. Run migrations
npm run migrate
# 7. Load seed data (prints demo logins and sample ticket codes)
npm run seed                # `npm run seed -- --reset` wipes and re-seeds
# 8 + 9. Start the app (the backend renders the frontend; this also compiles the browser scripts)
npm run dev
# 10. Open the application
#     Attendee site: http://localhost:3000/
#     Staff console: http://localhost:3000/staff/login
```

Steps 5–7 can be run in one go with `npm run setup`.

For a production build: `npm run build && npm start` (runs `dist/server.js`).

There is no separate frontend server. Express renders every page, and `npm run dev` / `npm run build` compile the browser TypeScript into `public/js`.

## 6. Environment Variables

All variables are listed in [.env.example](.env.example) with placeholder values.

| Variable | Required | Description |
|---|---|---|
| `NODE_ENV` | yes | `development`, `production` or `test` |
| `PORT` | no | HTTP port (default 3000) |
| `APP_URL` | no on Vercel/Render | Public base URL used in ticket links and emails, e.g. `https://eventpass.example.com` |
| `DATABASE_URL` | yes | Postgres connection string |
| `TEST_DATABASE_URL` | for tests | Separate database, wiped by the test suite |
| `DATABASE_SSL` | no | `true` for hosted databases that need TLS, if `sslmode=require` isn't already in the URL |
| `SESSION_SECRET` | yes in production | Long random string that signs session cookies |
| `TICKET_HMAC_SECRET` | yes in production | Long random string that signs ticket codes. **Changing it invalidates every issued ticket.** |
| `EMAIL_TRANSPORT` | no | `ethereal` (default; creates a throwaway sandbox inbox), `smtp`, `capture` (tests) or `disabled` |
| `SMTP_HOST`, `SMTP_PORT`, `SMTP_SECURE`, `SMTP_USER`, `SMTP_PASS` | when `smtp` | SMTP server, e.g. a fixed Ethereal or Mailtrap sandbox account |
| `MAIL_FROM` | no | Sender, e.g. `EventPass <no-reply@eventpass.local>` |
| `ALLOW_DEMO_SEED` | no | Must be `true` to run the seed script when `NODE_ENV=production` |

To generate a secret: `node -e "console.log(require('crypto').randomBytes(48).toString('base64url'))"`

In production the app refuses to start without `SESSION_SECRET` and `TICKET_HMAC_SECRET`. The fallback values only exist for local development and tests.

## 7. Demo Accounts

Created by `npm run seed`:

| Role | Username | Password | Can do |
|---|---|---|---|
| Organizer | `organizer` | `Organizer@2026` | Everything: events, registrations, waitlist, check-in, staff, audit log |
| Door staff | `doorstaff` | `DoorStaff@2026` | Check-in (with undo) and their own settings |

**Seeded events** (dates are relative to the day you run the seed, in Cebu time):

| Event | When | Capacity | State |
|---|---|---|---|
| Cebu Dev Meetup 2026 (Ayala Center Cebu, Function Room 2) | today 9:00 AM – 11:30 PM | 30 | Published; 11 registered, 4 checked in, 1 cancelled |
| Cebu Startup Pitch Night | today 5:00 PM – 11:30 PM | 8 | Published, **Full**, 3 waitlisted, 1 cancelled |
| UX Writing Workshop | today + 5 days | 25 | Published (check-in refused: not the event day) |
| Cloud Native Cebu | today + 20 days | 120 | Draft (hidden from attendees) |
| Odoo ERP Bootcamp | today + 10 days | 20 | Closed |
| Cebu Hack Night | 7 days ago | 15 | Published, shown as Ended; has no-shows |

The seed script prints sample ticket codes and private ticket links for confirmed, checked-in, cancelled and waitlisted tickets. Seeded attendees use `@example.com` addresses.

## 8. Database Structure

Schema: [db/migrations/001_initial_schema.sql](db/migrations/001_initial_schema.sql). Migrations are tracked in `schema_migrations`.

**`staff_users`**
- Columns: `id`, `name`, `username`, `password_hash`, `role` (`organizer` | `door_staff`), `is_active`, `last_login_at`, timestamps
- Unique index on `lower(username)`

**`events`**
- Columns: `id`, `title`, `description`, `venue`, `starts_at`, `ends_at` (`timestamptz`), `capacity`, `status` (`draft` | `published` | `closed`), `ticket_prefix`, `created_by` / `updated_by` → `staff_users`
- Checks: `ends_at > starts_at`, `capacity BETWEEN 1 AND 100000`, prefix `^[A-Z]{2,4}$`
- Index on `(status, starts_at)`

**`registrations`**
- Columns:
  - `id`, `event_id` → `events` (`ON DELETE RESTRICT`)
  - `full_name`, `email`, `mobile` (check `^09\d{9}$`)
  - `ticket_code` (unique), `access_token` (unique; the secret for the private ticket link)
  - `status` (`confirmed` | `checked_in` | `waitlisted` | `cancelled`), `registered_at`
  - `waitlisted_at`, `promoted_at` / `promoted_by`
  - `checked_in_at` / `checked_in_by`
  - `cancelled_at` / `cancelled_by` / `cancelled_by_attendee`
  - `last_undo_at` / `last_undo_by`
- Consistency checks:
  - `checked_in` ⇔ `checked_in_at` is set
  - `cancelled` ⇒ `cancelled_at` is set
  - `waitlisted` ⇒ `waitlisted_at` is set
- **Partial unique index** `registrations_one_active_per_email` on `(event_id, lower(email)) WHERE status <> 'cancelled'`: one active registration per email per event, while cancelled rows don't block re-registering
- Indexes: `(event_id, status)`, waitlist order `(event_id, waitlisted_at, id) WHERE status = 'waitlisted'`, `registered_at`

**`audit_logs`**
- Columns: `id`, `staff_user_id` → `staff_users` (null for attendee self-service), `actor_label`, `action`, `target_type`, `target_id`, `event_id`, `details` (jsonb), `created_at`
- Indexes on time, action and event
- Append-only: the app never updates or deletes rows

**`email_logs`**
- Every email attempt with its real result: `sent` | `failed` | `skipped`, plus the error and the sandbox preview URL

**`session`**
- Server-side sessions (connect-pg-simple)

| Status | Counts toward capacity | Scan result |
|---|---|---|
| Confirmed | Yes | **Checked in** (green) when scanned on the event day |
| Checked in | Yes | **Already checked in** + original time (yellow) |
| Waitlisted | No | **On waitlist — not confirmed** (red) |
| Cancelled | No | **Cancelled** (red) |
| Unknown / forged / other event | No | **Invalid ticket** (red) |

## 9. Features by Level

### Level 1: Core
- **Event listing and details**
  - Upcoming published events with date, 12-hour times, venue and "N of M spots left"
  - Past events listed separately and marked **Ended**
  - Full events show **Full** and disable registration
- **Registration**
  - Required name, email and PH mobile (exactly 11 digits starting with 09; `+63`, spaces and dashes are normalised)
  - Field-level errors
  - Duplicate-email check, plus a database unique index as a backstop
  - Capacity re-checked inside a locked transaction
- **Ticket and QR**
  - Private ticket page at `/t/<token>`: event, date, time, venue, attendee, ticket code, QR (ticket code only)
  - Save-as-PNG, print and copy-code buttons; mobile layout
- **Ticket lookup**
  - `/tickets/find` with ticket code + email or mobile
  - Every mismatch gets the same "Ticket not found" message
- **Staff authentication**
  - Bcrypt hashes; session regenerated on sign-in; user reloaded from the database on every request, so deactivation takes effect immediately
  - Every `/staff` route is guarded on the server
- **Check-in**
  - Choose an event; manual code entry
  - Green / yellow / red results with icon and text
  - Ticket must belong to the selected event, be Confirmed, and it must be the event day in Cebu
  - Timestamp and staff member are saved
- **Attendee list** per event
  - Name, email, mobile, ticket code, registration time, status
  - Registered / capacity and checked in / registered
  - Search by name, email or code; status filter

### Level 2: Intermediate
- **Event management** (Organizer)
  - Create and edit title, description, venue, date, start and end time, capacity, status
  - Publish / Close actions
  - Validation: end after start, capacity ≥ 1, capacity not below active registrations (checked under a row lock)
- **Waitlist**
  - Join when full; the real position is shown (#n)
  - Waitlisted tickets have no QR and don't count toward capacity
  - Waitlist page plus per-event queue; organizers can promote only the first person, and only when a spot is free
  - Promotion confirms the ticket and emails it
- **Cancellation**
  - Attendees cancel from their ticket page by confirming their email
  - Staff cancel from the attendee list or the registration page
  - Checked-in tickets can't be cancelled
  - Cancelled tickets scan as **Cancelled** and don't block re-registering
- **Dashboard**
  - Totals and per-event capacity / confirmed / waitlisted / cancelled / checked-in / no-shows
  - No-shows appear only after the event starts
  - Check-in progress bars, a 14-day registrations chart (with a table view), recent activity
  - Live counter on the check-in screen (polls every 5 s and updates immediately after a scan)
- **CSV export** per event
  - UTF-8 with BOM and CRLF, so Excel reads accents correctly
  - Mobile numbers kept as text so the leading 0 survives
  - Formula-injection guard
  - 12-hour Cebu times
- **Undo check-in**
  - Available from the check-in screen, the attendee list and the registration page
  - Returns the ticket to Confirmed, records who and when (row + audit log with the original check-in), and the ticket can be checked in again

### Level 3: Advanced
- **Camera scanning**
  - html5-qrcode with the back camera; clear permission, no-camera, camera-busy and not-HTTPS messages
  - Result shown for about 2 s with a countdown bar, then the scanner resumes
  - The same QR is ignored for 3.5 s, so a ticket held in view isn't re-submitted every frame
  - Manual entry always available; camera stops when you leave the page or hide the tab
- **Race-condition protection**: see section 11
- **Secure QR content**
  - Code is `PREFIX-XXXX-XXXX-XXXX-CCCC`: 60 random bits plus a 20-bit HMAC-SHA256 check
  - Forged, edited or sequential codes are rejected before any database lookup
  - The QR holds only the code, never personal data
  - The private ticket link uses a separate 192-bit random token
  - Rate limits on lookup, registration, cancellation, staff sign-in and check-in
- **Email**
  - Registration confirmation (QR image inline plus ticket link), waitlist confirmation (no QR), and promotion notice (QR plus link)
  - Credentials only in environment variables
  - Failures are logged as `failed`, and the UI never claims an email was sent when it wasn't
- **Roles and audit log**
  - Organizer and Door staff, enforced on the server; navigation hides what a role can't use
  - Audit log records:
    - event created / edited (with changed fields) / published / closed
    - registration cancelled (staff or attendee)
    - waitlist promotion
    - check-in and undo check-in
    - staff created / updated / password reset
    - sign-in
  - Each entry stores who, what, target, event and time
  - Organizers can filter the log by action and event
- **Deployment**: Vercel configuration and instructions are included (section 12). **Not yet deployed.**

## 10. Acceptance Checklist

`[x]` = passed and verified. `[ ]` = not yet tested (no check has failed). "How verified" says what was actually run: **auto** = automated test in `tests/`, **browser** = Chrome driven by Playwright, **manual** = run by hand.

### Level 1
- [x] Register for Cebu Dev Meetup 2026 on a phone-sized screen and see a ticket with a QR code. *(browser: 390×844 viewport, registered through the form, ticket page shows status, QR and code)*
- [ ] Scan the QR with any phone QR app and confirm it shows the same ticket code. *(**Not tested with a phone app.** The ticket's QR was decoded successfully by the ZXing-based scanner in Chrome and returned the exact ticket code.)*
- [x] Refresh the browser and retrieve the ticket using ticket code + email. *(auto)*
- [x] Wrong ticket code or wrong email shows "Ticket not found" without details. *(auto: identical response for both)*
- [x] Duplicate registration using the same email is blocked. *(auto, including different letter case and 5 simultaneous submissions)*
- [x] Invalid email and 10-digit mobile number both show validation errors. *(browser + auto)*
- [x] Seeded full event shows "Full" and disables registration. *(browser: Cebu Startup Pitch Night)*
- [x] Opening a staff page while signed out redirects to staff sign-in. *(auto)*
- [x] Valid ticket produces green "Checked in" with attendee name. *(browser camera + auto)*
- [x] Scanning the same ticket again produces yellow "Already checked in" with the original time. *(browser camera + auto)*
- [x] Made-up ticket code produces "Invalid ticket." *(browser + auto)*
- [x] Ticket belonging to another event produces "Invalid ticket." *(browser camera + auto)*
- [x] Attendee list displays correct registration and check-in totals. *(auto)*

### Level 2
- [x] Draft events are hidden from attendees. *(auto)*
- [x] Publishing an event makes it visible. *(auto)*
- [x] Event with end time before start time is rejected. *(auto)*
- [x] Capacity cannot be lowered below active registrations. *(auto)*
- [x] Full event allows waitlist registration. *(auto + browser)*
- [x] Waitlist position is displayed correctly. *(auto)*
- [x] Scanning a waitlisted ticket displays "On waitlist — not confirmed." *(auto)*
- [x] Cancelling a confirmed registration frees one spot. *(auto: attendee and staff)*
- [x] Cancelled ticket displays "Cancelled" when scanned. *(auto)*
- [x] First waitlisted attendee can be promoted successfully. *(auto, including refusing to skip the queue or promote into a full event)*
- [x] Promoted attendee receives a valid confirmed ticket. *(auto)*
- [x] Checked-in registrations cannot be cancelled. *(auto: attendee and staff)*
- [x] Undo check-in restores ticket eligibility and records the undo. *(auto + browser)*
- [x] Dashboard totals match the attendee list. *(auto)*
- [x] CSV export opens correctly in Excel. *(manual: opened in Excel 16; 10 columns, mobile kept as text with the leading 0, timestamps parsed as dates)*

### Level 3
- [ ] Camera scans a QR code displayed on another phone. *(**Not tested with a physical phone.** Tested in Chrome with a simulated camera showing a real ticket QR: scanned, checked in, then reported "Already checked in".)*
- [x] Scan result displays correctly and the scanner automatically prepares for the next scan. *(browser)*
- [x] Manual ticket entry remains available as a fallback. *(browser + auto, including the no-JavaScript form)*
- [x] Two browsers registering for the last spot simultaneously cannot exceed capacity. *(auto: 12 concurrent registrations for 1 spot gave exactly 1 confirmed; 20 concurrent into 7 spots gave 7 confirmed + 13 waitlisted)*
- [x] Two devices scanning the same ticket simultaneously cannot both produce a successful first check-in. *(auto: 8 concurrent scans from 2 signed-in sessions gave exactly 1 success, 7 "already", 1 audit entry)*
- [x] Sequential or modified ticket codes are rejected. *(auto)*
- [x] Ticket lookup and check-in endpoints have rate limiting. *(auto: also sign-in, registration and cancellation)*
- [x] Registration confirmation emails arrive in the configured sandbox inbox. *(manual: Ethereal accepted the message and returned a preview link; logged as `sent`)*
- [x] Waitlist promotion emails arrive in the configured sandbox inbox. *(manual: same as above; promotion email content also checked by auto test)*
- [x] Email contains the QR code or ticket link. *(auto: both, as an inline PNG attachment and the `/t/<token>` link)*
- [x] Door Staff cannot create or edit events. *(auto: pages and POSTs refused with 403)*
- [x] Organizer can create and edit events. *(auto)*
- [x] Application is accessible online through HTTPS. *(live: registration, waitlist, ticket QR, sign-in and check-in tested on https://daloy-ecru.vercel.app)*
- [ ] Camera functionality works on the deployed mobile application. *(**Not tested**: needs a real phone)*

### Additional checks run
- Check-in on a day other than the event day is refused ("Not the event day"). *(auto)*
- A failed email send is recorded as `failed` with the error, never as sent. *(manual: unreachable SMTP server)*
- CSRF tokens are required on every form and API call. *(auto)*
- Door staff can't reach `/staff`, events, registrations, waitlist, staff or audit pages. *(auto)*
- No console errors, failed requests or horizontal overflow on any page at 1440×900 and 390×844. *(browser)*
- The camera is released when the scanner is stopped. *(browser)*

## 11. Architecture and Technical Decisions

**Structure: vertical slices.** Each feature owns its routes, use cases, queries and views:

```
src/
  app.ts, server.ts            Express app factory and entry point (api/index.ts reuses the app for Vercel)
  features/
    attendee-registration/     public listing, event page, registerAttendee use case
    tickets/                   ticket page, QR PNG, lookup, self-cancel
    staff-auth/                sign-in / sign-out
    dashboard/                 overview and stats
    event-management/          create/edit/publish/close, attendee list, CSV
    attendee-management/       all registrations, staff cancel, resend email
    waitlist/                  queues and promoteNext
    check-in/                  checkInTicket, undo, live counter + client/scanner.ts
    staff-management/          staff accounts (Organizer)
    audit-log/                 audit viewer (Organizer)
    account-settings/          change own password
  shared/                      db pool + migrations, config, validation, tickets, time,
                               email, audit, HTTP guards/CSRF/rate limits, layouts and partials
```

Routes stay thin. Business rules live in use-case functions such as `registerAttendee`, `checkInTicket`, `promoteNext` and `cancelLockedRegistration`, which the tests call directly as well as through HTTP.

**Authentication and authorization**
- Server-side sessions in Postgres; cookies are `httpOnly`, `sameSite=lax`, and `secure` in production
- The session ID is regenerated on sign-in
- `loadUser` re-reads the staff row on every request, so deactivated users lose access immediately
- `requireStaff` and `requireRole('organizer')` guard every staff route; hiding menu items is only a convenience
- Synchronizer-token CSRF: a hidden `_csrf` field, or the `X-CSRF-Token` header for fetch calls
- Sign-in failures return one generic message, and unknown usernames are compared against a dummy hash to reduce timing differences

**Registration and capacity**
- `registerAttendee` runs in a transaction that first takes `SELECT … FROM events WHERE id = $1 FOR UPDATE`
- It then checks status and end time, looks for an active registration with the same email, and counts `confirmed + checked_in`
- Below capacity → Confirmed. Otherwise → Waitlisted (if the person asked) or Full.

**Waitlist**
- The queue is ordered by `(waitlisted_at, id)`, and the position is computed live
- `promoteNext` locks the event, re-counts, takes the first waitlisted row with `FOR UPDATE`, and refuses if a different person was expected (stale page) or the event is full
- The email is sent after the transaction commits

**QR token security**
- `generateTicketCode` = prefix + 12 Crockford-base32 random characters (60 bits) + 4-character HMAC-SHA256 check over prefix and body
- `parseTicketCode` normalises input (case, spaces, dashes, look-alike characters) and verifies the HMAC in constant time before any database query
- The QR holds only this code. The ticket page uses a separate random `access_token` (24 bytes, base64url) that is never shown in the QR or to staff.
- Ticket pages send `Cache-Control: no-store`, `noindex` and `no-referrer`

**Race-condition prevention**
- *Last spot:* the event row lock (`FOR UPDATE`) makes concurrent registrations for one event run one at a time, so the capacity count is always current. The partial unique index catches the same email submitted at the same instant; that error is reported as a duplicate.
- *Double scan:* check-in is a conditional `UPDATE registrations SET status = 'checked_in' … WHERE id = $1 AND status = 'confirmed' RETURNING *`. Postgres row-locks during the update, so a second device's update waits, re-reads the row, matches nothing, and that device is told "Already checked in" with the winner's time.
- *Undo / cancel / promote* use `FOR UPDATE` on the rows they change.

**Check-in logic** (`checkInTicket`)
1. Event must exist and not be Draft.
2. Code must pass the signature check, otherwise "Invalid ticket".
3. Code must belong to the selected event, otherwise "Invalid ticket".
4. Status: Cancelled / Waitlisted / already checked in → the matching result.
5. Confirmed tickets are accepted only between the event's start date and end date in Asia/Manila.
6. Conditional update, then an audit entry.

The endpoint is JSON for the scanner. A plain form POST renders the same result without JavaScript.

**Audit logging**
- `recordAudit` writes in the same transaction as the change, so an action and its record commit together
- Each entry stores the actor (staff id plus a name label that survives renames), action, target type/id, event and JSON details

**Email delivery**
- `sendTicketEmail` builds HTML + text, attaches the QR as an inline PNG for confirmed tickets, sends through the configured transport, and writes `email_logs` with the real outcome
- It never throws into the request; the ticket page and staff flash messages report what actually happened

**Time zone**
- Stored as `timestamptz` (UTC)
- Converted with `Intl` using `Asia/Manila` for display (12-hour, AM/PM), form inputs, event-day checks and CSV

**Frontend and design**
- Server-rendered pages that work without JavaScript; small ES modules add the camera, dialogs, toasts, live polling and chart tooltips
- The brand colours (blues `#0068ff` / `#0c52a1`, navy `#0b1f3a`, teal accent) draw on the CubeTech palette. The console layout (sidebar, breadcrumbs, stat tiles, cards and tables) follows a Pebble-style dashboard structure.
- The name EventPass and its mark are original

## 12. Deployment Instructions (Supabase + Vercel + Render)

Both hosts run the same app against one Supabase database. Use the **same `TICKET_HMAC_SECRET`** on both, or tickets issued on one site are rejected on the other.

1. **Database (Supabase):** click Connect, then copy the **Transaction pooler** string (port 6543) and put the database password in it. Save it as `DATABASE_URL` in a git-ignored `.env.deploy`, with `DATABASE_SSL=true`, `SESSION_SECRET`, `TICKET_HMAC_SECRET` and `EMAIL_TRANSPORT`.
2. **Schema and first account**, from your machine:
   ```bash
   npx tsx --env-file=.env.deploy src/shared/db/migrate.ts
   npx tsx --env-file=.env.deploy src/scripts/create-organizer.ts <username> "<Full name>"
   ```
   The second command prints a random password once. Don't load the demo seed on a public site unless you accept that its passwords are published in this README.
3. **GitHub:** push the repository.
4. **Vercel:** import the repository and add the variables from `.env.deploy`. Build settings come from [vercel.json](vercel.json). Don't add `NODE_ENV`: Vercel sets it at runtime, and setting it yourself makes the install skip the build tools.
5. **Render:** New > Blueprint, pick the repository, and fill in the values it asks for. Settings come from [render.yaml](render.yaml). Free services sleep when idle, so the first visit can be slow.
6. Open `/healthz` on each site. `{"ok":true}` means the database is reachable.

`APP_URL` is only needed for a custom domain; otherwise the app uses the address the host provides. Both hosts serve HTTPS, which browsers require for camera access.

**Supabase security:** Supabase exposes `public` tables through its own web API. Migration `002_lock_down_data_api.sql` enables row-level security and revokes that API's access, so only this app can read the data.

**TypeScript stays on version 6:** Vercel's function builder crashes with TypeScript 7.

## 13. Known Limitations

- **Three checks that need a real phone are untested** (see section 2).
- **Emails fail on Render.** In live testing the Vercel site's emails were accepted by the sandbox and the Render site's were logged as `failed`, most likely because Render's free plan blocks outgoing SMTP ports. Registration and tickets still work.
- **Rate limits are stored in memory per instance.** On serverless or multiple instances each instance counts separately, so limits are looser than configured. A shared store such as Redis would make them exact.
- **Check-in counter** updates by polling every 5 s, not over websockets. A device's own scans update immediately.
- **Ethereal** (default transport) creates a new throwaway inbox each time the server starts; its login is printed to the server console. Use a fixed SMTP account in production. Messages go to the sandbox only and are never delivered to real addresses.
- **Event day** means the calendar dates covered by the event in Cebu time. Check-in is allowed all day on those dates, including before the start time.
- **Closed events** are hidden from the public site entirely (the same as Drafts). Their existing tickets can still be checked in.
- No self-service password reset by email. Organizers reset staff passwords.
- Waitlist promotion is manual; nothing promotes automatically when someone cancels.

## 14. Testing Guide

**Automated** (44 tests; uses `TEST_DATABASE_URL`, which is **wiped**):

```bash
npm run typecheck   # server, tests and browser scripts
npm test            # unit, integration (HTTP), concurrency and rate-limit tests
```

| File | Covers |
|---|---|
| `tests/unit.test.ts` | ticket code generation and forgery rejection, mobile/email validation, Manila 12-hour time |
| `tests/registration.test.ts` | registration, duplicates, re-register after cancel, Full / waitlist, draft/closed/ended, **concurrent last-spot and duplicate-email races**, ticket lookup, self-cancel, QR download |
| `tests/checkin.test.ts` | all scan results, **8 simultaneous scans**, wrong day, undo + re-check-in, no-JS form, live counter |
| `tests/staff.test.ts` | auth redirects, role restrictions, CSRF, event create/edit rules, publish, staff cancel, promotion + email, **concurrent promotions**, dashboard vs attendee-list totals, CSV format, email contents, staff management |
| `tests/ratelimit.test.ts` | lookup, sign-in, check-in, registration and cancellation limits |

**Manual walkthrough**

1. `npm run seed -- --reset`, then `npm run dev`.
2. On a phone-sized window, open `http://localhost:3000`:
   - Register for **Cebu Dev Meetup 2026** and check the ticket and QR.
   - Open **Cebu Startup Pitch Night**: it shows Full, and you can join the waitlist.
3. On the ticket page:
   - Note the code, then use **My ticket** with the code and your email.
   - Try a wrong email: it says "Ticket not found".
4. Sign in as `doorstaff`:
   - Choose Cebu Dev Meetup and start the camera.
   - Show the ticket QR from another screen: green, then scan again for yellow.
   - Type a made-up code: red.
   - Undo a check-in from "Recent check-ins".
5. Sign in as `organizer`:
   - Dashboard; Events → an event → attendee list, search, CSV
   - Waitlist → Promote, and check the sandbox email link on the registration page
   - Cancel a registration; Audit log
6. Camera on a real phone needs HTTPS: use the deployed site, or a tunnel to your machine.

## 15. Submission Summary

| | |
|---|---|
| Final achieved level | **Level 3 implemented**. Verified through Level 2, except one Level 1 check that needs a real phone. Level 3 still needs deployment and real-phone camera checks. |
| Completed features | Everything listed in section 9 |
| Acceptance results | **39 passed, 0 failed, 3 not yet tested** (phone QR app, physical-phone camera scan, deployed mobile camera) |
| Automated tests | 44 / 44 passing |
| Demo accounts | `organizer` / `Organizer@2026`, `doorstaff` / `DoorStaff@2026` |
| Local URLs | Attendee site http://localhost:3000/ · Staff console http://localhost:3000/staff/login |
| Deployed URL | Not yet deployed |
