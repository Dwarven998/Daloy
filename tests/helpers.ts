// Shared test setup. Each test file runs in its own process (node --test),
// against TEST_DATABASE_URL, which is wiped and re-seeded per file.
import './env';
import request from 'supertest';
import type { Express } from 'express';
import { pool, transaction } from '../src/shared/db/pool';
import { migrate } from '../src/shared/db/migrate';
import { createApp, type AppOptions } from '../src/app';
import { resetData, seedDemoData, type SeedSummary, DEMO_STAFF } from '../src/scripts/seed';
import { generateAccessToken, generateTicketCode } from '../src/shared/lib/tickets';

export { pool };

export async function resetDatabase(): Promise<SeedSummary> {
  await migrate(pool, { log: () => {} });
  return transaction(async (client) => {
    await resetData(client);
    return seedDemoData(client);
  });
}

/** Lenient limits so functional tests are not throttled; rate-limit tests pass their own. */
export function makeApp(options: AppOptions = {}): Express {
  const loose = { limit: 10_000 };
  return createApp({
    rateLimits: { lookup: loose, register: loose, cancel: loose, login: loose, checkIn: loose, ...(options.rateLimits ?? {}) },
  });
}

export const csrfFrom = (html: string): string => {
  const m = /name="_csrf" value="([^"]+)"/.exec(html) ?? /data-csrf="([^"]+)"/.exec(html);
  if (!m) throw new Error('No CSRF token on page');
  return m[1]!;
};

export type Agent = ReturnType<typeof request.agent>;

/** A cookie-keeping client with a CSRF token from `path`. */
export async function visitor(app: Express, path = '/tickets/find'): Promise<{ agent: Agent; csrf: string }> {
  const agent = request.agent(app);
  const res = await agent.get(path);
  return { agent, csrf: csrfFrom(res.text) };
}

export async function signIn(app: Express, username: 'organizer' | 'doorstaff'): Promise<{ agent: Agent; csrf: string }> {
  const agent = request.agent(app);
  const page = await agent.get('/staff/login');
  const password = DEMO_STAFF.find((s) => s.username === username)!.password;
  const res = await agent.post('/staff/login').type('form').send({ _csrf: csrfFrom(page.text), username, password });
  if (res.status !== 303) throw new Error(`Sign-in failed for ${username}: ${res.status}`);
  // Session is regenerated on sign-in, so fetch a fresh token.
  const after = await agent.get('/staff/check-in');
  return { agent, csrf: csrfFrom(after.text) };
}

let prefixCounter = 0;
const PREFIXES = ['TA', 'TB', 'TC', 'TD', 'TE', 'TF', 'TG', 'TH', 'TJ', 'TK', 'TM', 'TN', 'TP', 'TQ', 'TR', 'TS'];

/** Inserts an event directly. Default: published, happening right now (today in Cebu). */
export async function createEvent(opts: { capacity?: number; status?: string; startsAt?: Date; endsAt?: Date; title?: string } = {}): Promise<{ id: number; prefix: string }> {
  const now = Date.now();
  const prefix = PREFIXES[prefixCounter++ % PREFIXES.length]!;
  const { rows } = await pool.query<{ id: number }>(
    `INSERT INTO events (title, venue, starts_at, ends_at, capacity, status, ticket_prefix)
     VALUES ($1, 'Test Venue, Cebu', $2, $3, $4, $5, $6) RETURNING id`,
    [
      opts.title ?? `Test Event ${prefixCounter}`,
      opts.startsAt ?? new Date(now - 30 * 60_000),
      opts.endsAt ?? new Date(now + 60 * 60_000),
      opts.capacity ?? 10,
      opts.status ?? 'published',
      prefix,
    ],
  );
  return { id: rows[0]!.id, prefix };
}

let personCounter = 0;
export function person(overrides: Partial<{ full_name: string; email: string; mobile: string }> = {}) {
  personCounter += 1;
  return {
    full_name: `Test Person ${personCounter}`,
    email: `person${personCounter}.${Date.now()}@example.com`,
    mobile: `0918${String(1000000 + personCounter).slice(-7)}`,
    ...overrides,
  };
}

/** Inserts a registration directly with the given status. */
export async function insertRegistration(eventId: number, prefix: string, status: 'confirmed' | 'checked_in' | 'waitlisted' | 'cancelled' = 'confirmed') {
  const p = person();
  const { rows } = await pool.query<{ id: number; ticket_code: string; access_token: string; email: string; full_name: string }>(
    `INSERT INTO registrations (event_id, full_name, email, mobile, ticket_code, access_token, status, waitlisted_at, checked_in_at, cancelled_at)
     VALUES ($1, $2, $3, $4, $5, $6, $7,
             CASE WHEN $7 = 'waitlisted' THEN clock_timestamp() END,
             CASE WHEN $7 = 'checked_in' THEN now() END,
             CASE WHEN $7 = 'cancelled' THEN now() END)
     RETURNING id, ticket_code, access_token, email, full_name`,
    [eventId, p.full_name, p.email, p.mobile, generateTicketCode(prefix), generateAccessToken(), status],
  );
  return rows[0]!;
}

export async function activeCount(eventId: number): Promise<number> {
  const { rows } = await pool.query<{ n: number }>(
    `SELECT count(*)::int AS n FROM registrations WHERE event_id = $1 AND status IN ('confirmed', 'checked_in')`,
    [eventId],
  );
  return rows[0]!.n;
}

export async function registrationStatus(id: number): Promise<string> {
  const { rows } = await pool.query<{ status: string }>('SELECT status FROM registrations WHERE id = $1', [id]);
  return rows[0]!.status;
}
