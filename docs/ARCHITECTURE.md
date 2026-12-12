# Architecture and technical decisions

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
