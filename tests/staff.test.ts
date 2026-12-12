import { after, before, test } from 'node:test';
import assert from 'node:assert/strict';
import request from 'supertest';
import { activeCount, createEvent, csrfFrom, insertRegistration, makeApp, pool, registrationStatus, resetDatabase, signIn, visitor } from './helpers';
import { outbox } from '../src/shared/email/mailer';
import { promoteNext } from '../src/features/waitlist/promoteNext';

const app = makeApp();
before(() => resetDatabase());
after(() => pool.end());

test('staff pages require sign-in; APIs answer 401 JSON', async () => {
  const anon = request(app);
  const page = await anon.get('/staff/events');
  assert.equal(page.status, 302);
  assert.equal(page.headers.location, '/staff/login');
  const api = await anon.get('/staff/api/events/1/check-in-status');
  assert.equal(api.status, 401);
});

test('wrong password is refused with a generic message', async () => {
  const { agent, csrf } = await visitor(app, '/staff/login');
  const res = await agent.post('/staff/login').type('form').send({ _csrf: csrf, username: 'organizer', password: 'wrong-password' });
  assert.equal(res.status, 401);
  assert.match(res.text, /Incorrect username or password/i);
});

test('door staff can check in but cannot open organizer pages or actions', async () => {
  const door = await signIn(app, 'doorstaff');
  assert.equal((await door.agent.get('/staff/check-in')).status, 200);
  for (const path of ['/staff', '/staff/events', '/staff/registrations', '/staff/waitlist', '/staff/team', '/staff/audit']) {
    const res = await door.agent.get(path);
    assert.ok(res.status === 403 || (res.status === 302 && res.headers.location === '/staff/check-in'), `${path} -> ${res.status}`);
  }
  const { id, prefix } = await createEvent();
  const reg = await insertRegistration(id, prefix, 'confirmed');
  const cancel = await door.agent.post(`/staff/registrations/${reg.id}/cancel`).type('form').send({ _csrf: door.csrf });
  assert.equal(cancel.status, 403);
  assert.equal(await registrationStatus(reg.id), 'confirmed');
  const create = await door.agent.post('/staff/events').type('form').send({ _csrf: door.csrf, title: 'Sneaky' });
  assert.equal(create.status, 403);
});

test('CSRF: state-changing requests without a valid token are rejected', async () => {
  const org = await signIn(app, 'organizer');
  const { id, prefix } = await createEvent();
  const reg = await insertRegistration(id, prefix, 'confirmed');
  const res = await org.agent.post(`/staff/registrations/${reg.id}/cancel`).type('form').send({ _csrf: 'forged' });
  assert.equal(res.status, 403);
  const api = await org.agent.post('/staff/api/check-in').send({ eventId: id, code: reg.ticket_code });
  assert.equal(api.status, 403);
  assert.equal(await registrationStatus(reg.id), 'confirmed');
});

test('organizer creates and edits an event; capacity cannot drop below active registrations', async () => {
  const org = await signIn(app, 'organizer');
  const created = await org.agent.post('/staff/events').type('form').send({
    _csrf: org.csrf, title: 'Integration Test Night', venue: 'Cebu IT Park', description: '', date: '2099-05-01', start_time: '18:00', end_time: '21:00', capacity: '3', status: 'published',
  });
  assert.equal(created.status, 303);
  const id = Number(/\/staff\/events\/(\d+)/.exec(created.headers.location!)![1]);
  const { rows } = await pool.query('SELECT starts_at, ticket_prefix FROM events WHERE id = $1', [id]);
  assert.equal(new Date(rows[0].starts_at).toISOString(), '2099-05-01T10:00:00.000Z', 'stored as 6:00 PM Cebu time');
  assert.equal(rows[0].ticket_prefix, 'ITN');

  await insertRegistration(id, 'ITN', 'confirmed');
  await insertRegistration(id, 'ITN', 'confirmed');
  const shrink = await org.agent.post(`/staff/events/${id}`).type('form').send({
    _csrf: org.csrf, title: 'Integration Test Night', venue: 'Cebu IT Park', description: '', date: '2099-05-01', start_time: '18:00', end_time: '21:00', capacity: '1', status: 'published',
  });
  assert.equal(shrink.status, 422);
  assert.match(shrink.text, /at least 2/i);

  const badTimes = await org.agent.post('/staff/events').type('form').send({
    _csrf: org.csrf, title: 'Backwards', venue: 'Somewhere', date: '2099-05-01', start_time: '18:00', end_time: '17:00', capacity: '5', status: 'draft',
  });
  assert.equal(badTimes.status, 422);
});

test('staff cancellation releases the spot; checked-in registrations cannot be cancelled', async () => {
  const org = await signIn(app, 'organizer');
  const { id, prefix } = await createEvent({ capacity: 2 });
  const a = await insertRegistration(id, prefix, 'confirmed');
  const b = await insertRegistration(id, prefix, 'checked_in');

  const ok = await org.agent.post(`/staff/registrations/${a.id}/cancel`).type('form').send({ _csrf: org.csrf });
  assert.equal(ok.status, 303);
  assert.equal(await activeCount(id), 1);

  const refused = await org.agent.post(`/staff/registrations/${b.id}/cancel`).type('form').send({ _csrf: org.csrf });
  assert.equal(refused.status, 303); // redirected back with an error flash
  assert.equal(await registrationStatus(b.id), 'checked_in');
  const page = await org.agent.get(refused.headers.location!);
  assert.match(page.text, /cannot be cancelled|can’t be cancelled|checked in/i);
});

test('waitlist: promote first in line only when a spot is free; promotion emails the attendee', async () => {
  const org = await signIn(app, 'organizer');
  const { id, prefix } = await createEvent({ capacity: 1 });
  const holder = await insertRegistration(id, prefix, 'confirmed');
  const first = await insertRegistration(id, prefix, 'waitlisted');
  const second = await insertRegistration(id, prefix, 'waitlisted');

  // Full: promotion refused.
  const full = await org.agent.post(`/staff/events/${id}/waitlist/promote`).type('form').send({ _csrf: org.csrf, registration_id: first.id });
  assert.equal(full.status, 303);
  assert.equal(await registrationStatus(first.id), 'waitlisted');

  await pool.query("UPDATE registrations SET status = 'cancelled', cancelled_at = now() WHERE id = $1", [holder.id]);

  // Skipping the queue is refused.
  const skip = await org.agent.post(`/staff/events/${id}/waitlist/promote`).type('form').send({ _csrf: org.csrf, registration_id: second.id });
  assert.equal(skip.status, 303);
  assert.equal(await registrationStatus(second.id), 'waitlisted');

  const before = outbox.length;
  const ok = await org.agent.post(`/staff/events/${id}/waitlist/promote`).type('form').send({ _csrf: org.csrf, registration_id: first.id });
  assert.equal(ok.status, 303);
  assert.equal(await registrationStatus(first.id), 'confirmed');
  assert.equal(outbox.length, before + 1);
  assert.equal(outbox.at(-1)!.kind, 'waitlist_promoted');
  assert.equal(outbox.at(-1)!.to, first.email);
  assert.equal(await activeCount(id), 1);
});

test('concurrency: two organizers promoting at once fill one free spot only', async () => {
  const { id, prefix } = await createEvent({ capacity: 1 });
  await insertRegistration(id, prefix, 'waitlisted');
  await insertRegistration(id, prefix, 'waitlisted');
  const { rows } = await pool.query("SELECT id, name, username, role FROM staff_users WHERE username = 'organizer'");
  const results = await Promise.allSettled([promoteNext(rows[0], id), promoteNext(rows[0], id), promoteNext(rows[0], id)]);
  assert.equal(results.filter((r) => r.status === 'fulfilled').length, 1);
  assert.equal(await activeCount(id), 1);
});

test('dashboard numbers come from the database', async () => {
  const org = await signIn(app, 'organizer');
  const { rows } = await pool.query("SELECT count(*)::int AS n FROM registrations WHERE status = 'checked_in'");
  const res = await org.agent.get('/staff');
  assert.equal(res.status, 200);
  assert.ok(res.text.includes(String(rows[0].n)));
});

test('CSV export: BOM, header row, Manila times, formula injection neutralised', async () => {
  const org = await signIn(app, 'organizer');
  const { id, prefix } = await createEvent();
  const reg = await insertRegistration(id, prefix, 'confirmed');
  await pool.query("UPDATE registrations SET full_name = '=HYPERLINK(\"http://x\")' WHERE id = $1", [reg.id]);
  const res = await org.agent.get(`/staff/events/${id}/export.csv`).buffer(true).parse((r, cb) => {
    const chunks: Buffer[] = [];
    r.on('data', (c: Buffer) => chunks.push(c));
    r.on('end', () => cb(null, Buffer.concat(chunks).toString('utf8')));
  });
  assert.equal(res.status, 200);
  assert.match(res.headers['content-type'], /text\/csv/);
  const text = res.body as string;
  assert.equal(text.charCodeAt(0), 0xfeff);
  assert.match(text, /Ticket code/);
  assert.match(text, /'=HYPERLINK/);
  assert.match(text, /(AM|PM)/);
});

test('staff management: organizer creates door staff; cannot deactivate self', async () => {
  const org = await signIn(app, 'organizer');
  const res = await org.agent.post('/staff/team').type('form').send({ _csrf: org.csrf, name: 'New Door', username: 'newdoor', password: 'Gate-Keeper-2026', role: 'door_staff' });
  assert.equal(res.status, 303);
  const fresh = request.agent(app);
  const page = await fresh.get('/staff/login');
  const login = await fresh.post('/staff/login').type('form').send({ _csrf: csrfFrom(page.text), username: 'newdoor', password: 'Gate-Keeper-2026' });
  assert.equal(login.status, 303);
  assert.equal(login.headers.location, '/staff/check-in');

  const { rows } = await pool.query("SELECT id FROM staff_users WHERE username = 'organizer'");
  await org.agent.post(`/staff/team/${rows[0].id}`).type('form').send({ _csrf: org.csrf, name: 'Olivia Organizer', role: 'door_staff' });
  const { rows: after } = await pool.query("SELECT role, is_active FROM staff_users WHERE username = 'organizer'");
  assert.equal(after[0].role, 'organizer');
  assert.equal(after[0].is_active, true);
});

test('draft events are hidden until published; publishing makes them visible', async () => {
  const org = await signIn(app, 'organizer');
  const { id } = await createEvent({ status: 'draft', title: 'Hidden Draft Gathering' });
  const anon = request(app);
  assert.doesNotMatch((await anon.get('/')).text, /Hidden Draft Gathering/);
  assert.equal((await anon.get(`/events/${id}`)).status, 404);
  const res = await org.agent.post(`/staff/events/${id}/status`).type('form').send({ _csrf: org.csrf, status: 'published' });
  assert.equal(res.status, 303);
  assert.match((await anon.get('/')).text, /Hidden Draft Gathering/);
  assert.equal((await anon.get(`/events/${id}`)).status, 200);
  const { rows } = await pool.query("SELECT count(*)::int AS n FROM audit_logs WHERE action = 'event.published' AND target_id = $1", [String(id)]);
  assert.equal(rows[0].n, 1);
});

test('emails contain the ticket link and the QR image; waitlist email has no QR', async () => {
  const { id } = await createEvent({ capacity: 1 });
  const { agent, csrf } = await visitor(app, `/events/${id}`);
  const p1 = { full_name: 'Mail Tester', email: `mail.${Date.now()}@example.com`, mobile: '09170000001' };
  await agent.post(`/events/${id}/register`).type('form').send({ _csrf: csrf, ...p1 });
  const confirmed = outbox.at(-1)!;
  const { rows } = await pool.query('SELECT access_token, ticket_code FROM registrations WHERE email = $1', [p1.email]);
  assert.ok(confirmed.html.includes(`/t/${rows[0].access_token}`), 'ticket link');
  assert.ok(confirmed.html.includes('cid:ticket-qr'));
  assert.equal(confirmed.attachments[0]!.filename, `ticket-${rows[0].ticket_code}.png`);
  assert.equal(confirmed.attachments[0]!.content.subarray(1, 4).toString(), 'PNG');

  const p2 = { full_name: 'Wait Tester', email: `wait.${Date.now()}@example.com`, mobile: '09170000002' };
  await agent.post(`/events/${id}/register`).type('form').send({ _csrf: csrf, ...p2, intent: 'waitlist' });
  const wl = outbox.at(-1)!;
  assert.equal(wl.kind, 'waitlist_joined');
  assert.equal(wl.attachments.length, 0);
  assert.match(wl.text, /not a confirmed ticket|waitlist/i);
});

test('dashboard and attendee list totals agree', async () => {
  const org = await signIn(app, 'organizer');
  const { id, prefix } = await createEvent({ capacity: 10, title: 'Totals Check Evening' });
  for (const s of ['confirmed', 'confirmed', 'checked_in', 'waitlisted', 'cancelled'] as const) await insertRegistration(id, prefix, s);
  const detail = await org.agent.get(`/staff/events/${id}`);
  assert.match(detail.text, /3\s*(<[^>]+>\s*)*\/\s*(<[^>]+>\s*)*10/, 'registered 3 / 10 on attendee list');
  const dash = await org.agent.get('/staff');
  const stats = dash.text.slice(dash.text.indexOf('Event statistics'));
  const row = stats.slice(stats.indexOf('Totals Check Evening'));
  const cells = [...row.matchAll(/data-label="(?:Capacity|Confirmed|Waitlisted|Cancelled|Checked in|No-shows)">(?:<strong>)?([^<]+)/g)].slice(0, 6).map((m) => m[1]!.trim());
  // capacity, confirmed (incl. checked in), waitlisted, cancelled, checked in, no-shows
  assert.deepEqual(cells, ['10', '3', '1', '1', '1', '2']);
});
