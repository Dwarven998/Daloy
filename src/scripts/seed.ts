// Demo data. Dates are relative to "today" in Cebu (Asia/Manila), so the
// event-day check-in rule can be tried right away.
//
//   npm run seed            — only seeds an empty database
//   npm run seed -- --reset — wipes events, registrations, staff and logs first
//
// Refuses to run when NODE_ENV=production unless ALLOW_DEMO_SEED=true.
import type { PoolClient } from 'pg';
import { pool, transaction } from '../shared/db/pool';
import { hashPassword } from '../shared/lib/passwords';
import { generateAccessToken, generateTicketCode } from '../shared/lib/tickets';
import { addDaysKey, fromManilaLocal, manilaDateKey } from '../shared/lib/time';

type Status = 'confirmed' | 'checked_in' | 'waitlisted' | 'cancelled';

interface SeedEvent {
  key: string;
  title: string;
  description: string;
  venue: string;
  dayOffset: number;
  start: string;
  end: string;
  capacity: number;
  status: 'draft' | 'published' | 'closed';
  prefix: string;
  people: [string, Status][];
}

const PEOPLE = [
  'Maria Santos', 'Juan Dela Cruz', 'Andrea Villanueva', 'Paolo Reyes', 'Kristine Lim', 'Mark Anthony Tan',
  'Bea Gonzales', 'Carlo Mendoza', 'Rhea Fernandez', 'Jerome Uy', 'Patricia Ong', 'Miguel Bautista',
  'Lea Navarro', 'Ramon Aquino', 'Grace Co', 'Joshua Ramos', 'Hannah Torres', 'Dennis Chua', 'Isabel Cruz',
  'Kevin Sy', 'Angela Rivera', 'Nico Salazar', 'Trisha Garcia', 'Vince Dizon', 'Camille Yap',
];

const list = (from: number, statuses: Status[]): [string, Status][] => statuses.map((s, i) => [PEOPLE[(from + i) % PEOPLE.length]!, s]);
const repeat = (s: Status, n: number): Status[] => Array.from({ length: n }, () => s);

export const DEMO_EVENTS: SeedEvent[] = [
  {
    key: 'meetup',
    title: 'Cebu Dev Meetup 2026',
    description: 'An evening of short talks and networking for Cebu developers: lightning talks on web, cloud and mobile, plus open Q&A. Bring a laptop if you want to join the hands-on segment.',
    venue: 'Ayala Center Cebu, Function Room 2',
    dayOffset: 0,
    start: '09:00',
    end: '23:30',
    capacity: 30,
    status: 'published',
    prefix: 'CDM',
    people: list(0, [...repeat('checked_in', 4), ...repeat('confirmed', 7), 'cancelled']),
  },
  {
    key: 'pitch',
    title: 'Cebu Startup Pitch Night',
    description: 'Eight early-stage teams pitch to a panel of local investors. Seats are limited.',
    venue: 'The Company Cebu, IT Park',
    dayOffset: 0,
    start: '17:00',
    end: '23:30',
    capacity: 8,
    status: 'published',
    prefix: 'CSP',
    people: list(12, [...repeat('confirmed', 7), 'checked_in', 'cancelled', ...repeat('waitlisted', 3)]),
  },
  {
    key: 'ux',
    title: 'UX Writing Workshop',
    description: 'A practical half-day workshop on microcopy, error messages and onboarding flows.',
    venue: 'Cebu IT Park, Skyrise 4 Training Room',
    dayOffset: 5,
    start: '13:00',
    end: '17:00',
    capacity: 25,
    status: 'published',
    prefix: 'UXW',
    people: list(5, repeat('confirmed', 6)),
  },
  {
    key: 'cloud',
    title: 'Cloud Native Cebu',
    description: 'Kubernetes, serverless and cost control for small teams. Agenda to follow.',
    venue: 'Waterfront Cebu City Hotel, Ballroom B',
    dayOffset: 20,
    start: '09:00',
    end: '16:00',
    capacity: 120,
    status: 'draft',
    prefix: 'CNC',
    people: [],
  },
  {
    key: 'odoo',
    title: 'Odoo ERP Bootcamp',
    description: 'Two-day hands-on bootcamp on Odoo inventory and accounting modules. Registration closed.',
    venue: 'University of San Carlos, Talamban Campus',
    dayOffset: 10,
    start: '08:30',
    end: '17:30',
    capacity: 20,
    status: 'closed',
    prefix: 'OEB',
    people: list(8, [...repeat('confirmed', 9), 'cancelled']),
  },
  {
    key: 'hack',
    title: 'Cebu Hack Night',
    description: 'A past build night: teams hacked on civic tech ideas until midnight.',
    venue: 'Ayala Center Cebu, Function Room 1',
    dayOffset: -7,
    start: '18:00',
    end: '23:00',
    capacity: 15,
    status: 'published',
    prefix: 'CHN',
    people: list(3, [...repeat('checked_in', 9), ...repeat('confirmed', 3), 'cancelled']),
  },
];

export const DEMO_STAFF = [
  { name: 'Olivia Organizer', username: 'organizer', password: 'Organizer@2026', role: 'organizer' as const },
  { name: 'Danilo Door', username: 'doorstaff', password: 'DoorStaff@2026', role: 'door_staff' as const },
];

const emailFor = (name: string) => `${name.toLowerCase().replace(/[^a-z]+/g, '.').replace(/^\.|\.$/g, '')}@example.com`;

let mobileCounter = 0;
const nextMobile = () => `0917${String(5550000 + ++mobileCounter).padStart(7, '0')}`;

export interface SeedSummary {
  events: Record<string, { id: number; title: string }>;
  staff: Record<string, number>;
  tickets: { event: string; name: string; status: Status; ticketCode: string; accessToken: string }[];
}

export async function seedDemoData(client: PoolClient, now: Date = new Date()): Promise<SeedSummary> {
  const summary: SeedSummary = { events: {}, staff: {}, tickets: [] };
  const today = manilaDateKey(now);

  for (const s of DEMO_STAFF) {
    const { rows } = await client.query<{ id: number }>(
      'INSERT INTO staff_users (name, username, password_hash, role) VALUES ($1, $2, $3, $4) RETURNING id',
      [s.name, s.username, await hashPassword(s.password), s.role],
    );
    summary.staff[s.username] = rows[0]!.id;
  }
  const organizerId = summary.staff.organizer!;
  const doorId = summary.staff.doorstaff!;

  for (const e of DEMO_EVENTS) {
    const day = addDaysKey(today, e.dayOffset);
    const startsAt = fromManilaLocal(day, e.start)!;
    const endsAt = fromManilaLocal(day, e.end)!;
    const { rows } = await client.query<{ id: number }>(
      `INSERT INTO events (title, description, venue, starts_at, ends_at, capacity, status, ticket_prefix, created_by, updated_by, created_at)
       VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $9, $10) RETURNING id`,
      [e.title, e.description, e.venue, startsAt, endsAt, e.capacity, e.status, e.prefix, organizerId, new Date(Math.min(now.getTime(), startsAt.getTime()) - 14 * 86400_000)],
    );
    const eventId = rows[0]!.id;
    summary.events[e.key] = { id: eventId, title: e.title };

    // Registrations spread over the 12 days before the event (or before now).
    const anchor = Math.min(now.getTime(), startsAt.getTime());
    for (const [i, [name, status]] of e.people.entries()) {
      const registeredAt = new Date(anchor - (e.people.length - i) * 7.5 * 3600_000);
      const ticketCode = generateTicketCode(e.prefix);
      const accessToken = generateAccessToken();
      const checkedInAt = status === 'checked_in' ? new Date(Math.min(now.getTime(), endsAt.getTime()) - (e.people.length - i) * 4 * 60_000) : null;
      const { rows: reg } = await client.query<{ id: number }>(
        `INSERT INTO registrations
           (event_id, full_name, email, mobile, ticket_code, access_token, status, registered_at,
            waitlisted_at, checked_in_at, checked_in_by, cancelled_at, cancelled_by_attendee)
         VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, $12, $13) RETURNING id`,
        [
          eventId, name, emailFor(name), nextMobile(), ticketCode, accessToken, status, registeredAt,
          status === 'waitlisted' ? registeredAt : null,
          checkedInAt, checkedInAt ? doorId : null,
          status === 'cancelled' ? new Date(registeredAt.getTime() + 3600_000) : null,
          status === 'cancelled',
        ],
      );
      summary.tickets.push({ event: e.key, name, status, ticketCode, accessToken });
      if (checkedInAt) {
        await client.query(
          `INSERT INTO audit_logs (staff_user_id, actor_label, action, target_type, target_id, event_id, details, created_at)
           VALUES ($1, $2, 'checkin.success', 'registration', $3, $4, $5, $6)`,
          [doorId, 'Danilo Door (@doorstaff)', reg[0]!.id, eventId, { full_name: name, ticket_code: ticketCode }, checkedInAt],
        );
      }
    }
    await client.query(
      `INSERT INTO audit_logs (staff_user_id, actor_label, action, target_type, target_id, event_id, details, created_at)
       VALUES ($1, 'Olivia Organizer (@organizer)', 'event.created', 'event', $2, $3, $4, now() - interval '14 days')`,
      [organizerId, String(eventId), eventId, { title: e.title }],
    );
  }
  return summary;
}

export async function resetData(client: PoolClient): Promise<void> {
  await client.query('TRUNCATE email_logs, audit_logs, registrations, events, staff_users, "session" RESTART IDENTITY CASCADE');
}

async function main(): Promise<void> {
  if (process.env.NODE_ENV === 'production' && process.env.ALLOW_DEMO_SEED !== 'true') {
    console.error('Refusing to seed demo data in production. Set ALLOW_DEMO_SEED=true to override.');
    process.exit(1);
  }
  const reset = process.argv.includes('--reset');
  const summary = await transaction(async (client) => {
    const { rows } = await client.query<{ n: number }>('SELECT (SELECT count(*) FROM staff_users) + (SELECT count(*) FROM events) AS n');
    if (Number(rows[0]!.n) > 0) {
      if (!reset) return null;
      await resetData(client);
    }
    return seedDemoData(client);
  });
  if (!summary) {
    console.log('Database already has data; nothing seeded. Run `npm run seed -- --reset` to wipe and re-seed.');
    return;
  }
  console.log('Seeded demo data.\n');
  console.log('Staff sign-in (/staff/login):');
  for (const s of DEMO_STAFF) console.log(`  ${s.role.padEnd(10)}  ${s.username} / ${s.password}`);
  console.log('\nSample tickets (Cebu Dev Meetup 2026 — today):');
  const appUrl = (process.env.APP_URL || 'http://localhost:3000').replace(/\/+$/, '');
  const pick = (status: Status) => summary.tickets.find((t) => t.event === 'meetup' && t.status === status);
  for (const status of ['confirmed', 'checked_in', 'cancelled'] as Status[]) {
    const t = pick(status);
    if (t) console.log(`  ${status.padEnd(10)}  ${t.ticketCode}  ${t.name}  ${appUrl}/t/${t.accessToken}`);
  }
  const w = summary.tickets.find((t) => t.status === 'waitlisted');
  if (w) console.log(`  waitlisted  ${w.ticketCode}  ${w.name}  (Cebu Startup Pitch Night)`);
}

if (require.main === module) {
  main()
    .catch((err) => {
      console.error(err);
      process.exitCode = 1;
    })
    .finally(() => pool.end());
}
