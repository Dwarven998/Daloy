# EventPass: Event Registration with QR Check-in

A web app for free community events in Cebu. Attendees register and get a QR ticket, and door staff check them in by scanning it with a phone or laptop camera.

| | |
|---|---|
| **Level** | **Level 3**: all 17 features are built, including all 6 Level 3 items |
| **Acceptance checks** | **26 of 29 pass**, 0 fail, 3 still need a test with a real phone |
| **Live app** | https://daloy-ecru.vercel.app (main) · https://eventpass-hl0i.onrender.com (backup) |
| **Stack** | TypeScript, Node.js, Express, EJS, PostgreSQL |

| Ticket on a phone | Camera check-in |
|---|---|
| <img src="docs/screenshots/ticket-phone.png" alt="Ticket page with QR code on a phone-sized screen" width="240"> | <img src="docs/screenshots/check-in.png" alt="Check-in screen showing a green Checked in result" width="520"> |

**Contents:** [Level reached](#level-reached) · [Setup](#setup) · [Demo logins and seed data](#demo-logins-and-seed-data) · [Acceptance checklist](#acceptance-checklist) · [Features](#completed-features) · [Data model](#data-model) · [Races and ticket security](#race-conditions-and-ticket-security) · [Limitations](#known-limitations) · [Tests](#tests)

## Level reached

| Level | Built | Checks passed | Still to test |
|---|---|---|---|
| Level 1: Core | 6 of 6 features | 11 of 12 | Scanning the QR with a phone QR app |
| Level 2: Intermediate | 5 of 5 features | 10 of 10 | None |
| Level 3: Advanced | 6 of 6 items | 5 of 7 | Scanning another phone's screen; camera on a phone using the live site |

A level counts as passed only when every one of its checks passes. The three open checks need a physical phone, so they are marked "Not tested" instead of "Pass".

## Setup

**You need:** [Node.js](https://nodejs.org) 20.19 or newer, and [PostgreSQL](https://www.postgresql.org/download/) 14 or newer, running.

**1. Get the code and install it**

```bash
git clone https://github.com/Dwarven998/Daloy.git
cd Daloy
npm install
```

**2. Create your `.env` file**

```bash
cp .env.example .env
```

Open `.env` and replace every `CHANGE_ME`:

| Variable | What to put |
|---|---|
| `DATABASE_URL` and `TEST_DATABASE_URL` | Your PostgreSQL password, in both lines |
| `SESSION_SECRET` and `TICKET_HMAC_SECRET` | Any two long random strings |

**3. Create the databases, tables and demo data**

```bash
npm run setup
```

This prints the demo logins and some sample ticket codes.

**4. Start the app**

```bash
npm run dev
```

- Attendee site: http://localhost:3000
- Staff sign-in: http://localhost:3000/staff/login

### Other commands

| Command | What it does |
|---|---|
| `npm run seed -- --reset` | **Deletes all data** and loads fresh demo data. Run it again on the day you test: the demo events are dated from the day you seed, and check-in only works on the event day. |
| `npm test` | Runs the 44 automated tests (wipes `TEST_DATABASE_URL` only) |
| `npm run typecheck` | Checks the TypeScript |
| `npm run build` then `npm start` | Runs the production build |
| `npm run migrate` | Applies new database migrations |

Every setting is explained in [.env.example](.env.example). To put the app online, see [docs/DEPLOYMENT.md](docs/DEPLOYMENT.md).

## Demo logins and seed data

These accounts are created by `npm run setup`, for local use:

| Role | Username | Password | Can do |
|---|---|---|---|
| Organizer | `organizer` | `Organizer@2026` | Everything |
| Door staff | `doorstaff` | `DoorStaff@2026` | Check-in only |

They do **not** work on the live sites, because these passwords are public.

| Seeded event | When | Use it to test |
|---|---|---|
| Cebu Dev Meetup 2026 (capacity 30) | Today | Registering and check-in |
| Cebu Startup Pitch Night (capacity 8) | Today | **Full** event, waitlist, promotion |
| UX Writing Workshop | In 5 days | Check-in refused on the wrong day |
| Cloud Native Cebu | In 20 days | Draft, hidden from attendees |
| Odoo ERP Bootcamp | In 10 days | Closed to registration |
| Cebu Hack Night | 7 days ago | Ended event with no-shows |

## Acceptance checklist

**How each check was done:** *Auto* = automated test in [tests/](tests). *Browser* = run in Chrome, at phone size where it matters. *Manual* = done by hand.

### Level 1: 11 of 12 pass

| # | Check | Result | How |
|---|---|---|---|
| 1 | Register for Cebu Dev Meetup 2026 on a phone-sized screen and see a ticket with a QR code | ✅ Pass | Browser, 390×844 |
| 2 | Scan the QR with any phone QR app: it shows the same ticket code | ⬜ Not tested | Needs a phone. The app's own scanner reads the QR and gets the same code. |
| 3 | Refresh the browser, then find the ticket again with ticket code + email | ✅ Pass | Auto |
| 4 | A wrong ticket code or wrong email shows "Ticket not found" and no details | ✅ Pass | Auto |
| 5 | Register the same email twice for one event: the second attempt is blocked | ✅ Pass | Auto |
| 6 | Submit a bad email and a 10-digit mobile number: both show errors | ✅ Pass | Auto, Browser |
| 7 | Open the seeded full event: it shows "Full" and the Register button is disabled | ✅ Pass | Browser |
| 8 | Open a staff page while signed out: you are sent to the sign-in page | ✅ Pass | Auto |
| 9 | Check in a valid ticket: green "Checked in" with the name | ✅ Pass | Auto, Browser |
| 10 | Check in the same ticket again: yellow "Already checked in" with the first time | ✅ Pass | Auto, Browser |
| 11 | Enter a made-up code, and a real code from a different event: both show "Invalid ticket" | ✅ Pass | Auto, Browser |
| 12 | The attendee list shows correct registered and checked-in totals | ✅ Pass | Auto |

### Level 2: 10 of 10 pass

| # | Check | Result | How |
|---|---|---|---|
| 1 | Create a Draft event: attendees cannot see it. Publish it: it appears | ✅ Pass | Auto |
| 2 | Try to save an event whose end time is before its start time: blocked | ✅ Pass | Auto |
| 3 | Try to lower capacity below the number registered: blocked with a message | ✅ Pass | Auto |
| 4 | Fill an event, then join the waitlist and see your position | ✅ Pass | Auto, Browser |
| 5 | Scan a waitlisted ticket: "On waitlist — not confirmed" | ✅ Pass | Auto |
| 6 | Cancel one confirmed registration: spots left goes up by 1; scanning it shows "Cancelled" | ✅ Pass | Auto |
| 7 | Promote the first waitlisted person: they now check in successfully | ✅ Pass | Auto |
| 8 | Try to cancel a checked-in registration: blocked | ✅ Pass | Auto |
| 9 | Undo a check-in: the ticket can be checked in again, and the undo is recorded | ✅ Pass | Auto, Browser |
| 10 | Dashboard counts match the attendee list. CSV export opens correctly in Excel | ✅ Pass | Auto; CSV opened by hand in Excel 16 |

### Level 3: 5 of 7 pass

| # | Check | Result | How |
|---|---|---|---|
| 1 | Scan a ticket from another phone's screen with the camera: correct result, then ready for the next scan | ⬜ Not tested | Needs two phones. Passes in Chrome with a simulated camera. |
| 2 | Two browsers register for the last spot at the same moment: only one gets it | ✅ Pass | Auto: 12 at once, 1 confirmed |
| 3 | Two devices check in the same ticket at the same moment: only one says "Checked in" | ✅ Pass | Auto: 8 at once, 1 checked in |
| 4 | Guess a sequential or edited ticket code: never valid | ✅ Pass | Auto |
| 5 | Registration and waitlist-promotion emails arrive in the sandbox inbox with the QR or ticket link | ✅ Pass | Manual (Ethereal); contents checked by Auto |
| 6 | Door staff cannot create or edit events; Organizer can | ✅ Pass | Auto |
| 7 | The deployed link works on a phone over HTTPS, including the camera | ⬜ Not tested | Needs a phone. Over HTTPS, registration, tickets and check-in pass on both live sites. |

## Completed features

**Level 1**
- **Events (01):** upcoming events with Cebu times and spots left; "Full" and "Ended" labels
- **Registration (02):** an error beside each field, duplicate emails blocked, capacity checked again on the server
- **Ticket (03):** phone-friendly page with a QR code; find it again with the code plus email or mobile
- **Staff sign-in (04):** passwords hashed with bcrypt; every staff page protected on the server
- **Check-in (05):** choose an event and enter a code; results use color, icon and text
- **Attendee list (06):** totals, search and status filter

**Level 2**
- **Event management (07):** create, edit, publish and close, with validation
- **Waitlist (08):** shows the person's position; staff promote the first in line
- **Cancellation (09):** by the attendee or by staff; the spot is freed
- **Dashboard (10):** counts per event, no-shows, live check-in counter, CSV export
- **Undo check-in (11):** records who did it and when

**Level 3**
- **Camera scanning (12):** shows the result for about 2 seconds, then scans again; manual entry is always there
- **Race conditions (13)** and **secure QR codes (14):** explained [below](#race-conditions-and-ticket-security)
- **Email (15):** sent on registration, when joining the waitlist, and on promotion
- **Roles and audit log (16):** Organizer and Door staff; the log shows who did what, and when
- **Deployment (17):** live over HTTPS on Vercel and Render, with a Supabase database

## Tech stack

| Part | Used |
|---|---|
| Language | TypeScript 6 |
| Backend | Node.js, Express 5 |
| Pages | EJS rendered on the server, plain CSS, small browser scripts |
| Database | PostgreSQL through `pg`, with parameterized SQL and no ORM |
| QR codes | `qrcode` to create, `html5-qrcode` to scan |
| Sign-in and security | `express-session`, `bcryptjs`, `helmet`, `express-rate-limit`, CSRF tokens |
| Email | `nodemailer` with an Ethereal sandbox inbox |
| Hosting | Vercel and Render, with Supabase |

The code is split by feature: each folder in [src/features/](src/features) holds that feature's routes, rules, queries and pages. Details are in [docs/ARCHITECTURE.md](docs/ARCHITECTURE.md).

## Data model

The full schema is in [db/migrations/](db/migrations). [db/supabase_setup.sql](db/supabase_setup.sql) is the same schema in one file.

| Table | Holds | Key columns |
|---|---|---|
| `events` | Events | `id`, `title`, `description`, `venue`, `starts_at`, `ends_at`, `capacity`, `status`, `ticket_prefix` |
| `registrations` | One row per ticket | `id`, `event_id`, `full_name`, `email`, `mobile`, `ticket_code` (unique), `access_token` (unique), `status`, `registered_at`, `checked_in_at`, `checked_in_by` |
| `staff_users` | Staff accounts | `id`, `name`, `username`, `password_hash`, `role`, `is_active` |
| `audit_logs` | Key actions | `id`, `staff_user_id`, `action`, `target_type`, `target_id`, `event_id`, `details`, `created_at` |
| `email_logs` | Each email and whether it was sent | `id`, `registration_id`, `kind`, `status`, `error` |
| `session` | Signed-in sessions | `sid`, `sess`, `expire` |

`registrations` also records who promoted, cancelled or undid a check-in, and when. Times are stored in UTC and shown in Cebu time.

| Ticket status | Uses a spot | What a scan shows |
|---|---|---|
| Confirmed | Yes | Checked in (green) |
| Checked in | Yes | Already checked in + first time (yellow) |
| Waitlisted | No | On waitlist — not confirmed (red) |
| Cancelled | No | Cancelled (red) |
| Unknown code or other event | — | Invalid ticket (red) |

## Race conditions and ticket security

- **Last spot:** registering runs in a transaction that locks the event row (`SELECT … FOR UPDATE`) before counting spots. People registering at the same moment are handled one at a time, so capacity can't be exceeded.
- **Same email twice at once:** a partial unique index allows only one active registration per email per event.
- **Double scan:** check-in is one statement, `UPDATE … SET status = 'checked_in' WHERE id = … AND status = 'confirmed'`. Only the first device changes the row; the second sees "Already checked in".
- **Ticket codes:** each code has 12 random characters plus a 4-character HMAC signature, such as `CDM-XXXX-XXXX-XXXX-CCCC`. Made-up, edited or sequential codes fail the signature check.
- **Privacy:** the QR holds only the ticket code. The ticket page's link uses a separate secret token.
- **Rate limits:** ticket lookup, check-in, registration, cancellation and sign-in are all limited.

## Known limitations

- **Three checks need a real phone** and are not tested yet (see the [checklist](#acceptance-checklist)).
- **Emails go to a sandbox inbox,** never to real attendees.
- **Emails fail on the Render site,** most likely because its free plan blocks outgoing mail ports. Registration and tickets still work there.
- **The Render site sleeps when idle,** so its first page can be slow.
- **Rate limits are counted per server,** so they are looser on Vercel, which can run several at once.
- **The live counter refreshes every 5 seconds** for scans made on other devices. Your own scans show immediately.
- **Closed events are hidden** from attendees. Tickets already issued still work.
- **Waitlist promotion is manual,** and there is no password reset by email. An Organizer can reset staff passwords.

## Tests

```bash
npm test
```

All 44 tests pass. They cover registration, ticket lookup, check-in, the waitlist, cancellation, roles, CSV export, rate limits, and simultaneous registrations, scans and promotions.
