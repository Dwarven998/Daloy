import { after, before, test } from 'node:test';
import assert from 'node:assert/strict';
import { activeCount, createEvent, insertRegistration, makeApp, person, pool, resetDatabase, visitor } from './helpers';
import { outbox } from '../src/shared/email/mailer';
import { registerAttendee } from '../src/features/attendee-registration/registerAttendee';

const app = makeApp();
before(() => resetDatabase());
after(() => pool.end());

async function register(eventId: number, data: Record<string, string>, intent?: string) {
  const { agent, csrf } = await visitor(app, `/events/${eventId}`);
  const res = await agent.post(`/events/${eventId}/register`).type('form').send({ _csrf: csrf, ...data, ...(intent ? { intent } : {}) });
  return { agent, res };
}

test('register: confirmed ticket, private ticket page with QR, email sent', async () => {
  const { id } = await createEvent({ capacity: 5 });
  const p = person();
  const before = outbox.length;
  const { agent, res } = await register(id, p);
  assert.equal(res.status, 303);
  assert.match(res.headers.location!, /^\/t\/[A-Za-z0-9_-]{32}$/);

  const page = await agent.get(res.headers.location!);
  assert.equal(page.status, 200);
  assert.match(page.text, /Confirmed/);
  assert.match(page.text, /class="ticket__qr/);
  assert.equal(page.headers['cache-control'], 'no-store');

  const { rows } = await pool.query('SELECT status, ticket_code FROM registrations WHERE event_id = $1 AND email = $2', [id, p.email]);
  assert.equal(rows[0].status, 'confirmed');
  assert.ok(page.text.includes(rows[0].ticket_code));

  assert.equal(outbox.length, before + 1);
  const mail = outbox.at(-1)!;
  assert.equal(mail.to, p.email);
  assert.equal(mail.kind, 'registration_confirmed');
  assert.ok(mail.text.includes(rows[0].ticket_code));
  const { rows: logs } = await pool.query("SELECT status FROM email_logs WHERE recipient = $1", [p.email]);
  assert.equal(logs[0].status, 'sent');
});

test('register: validation errors are shown and nothing is saved', async () => {
  const { id } = await createEvent();
  const { res } = await register(id, { full_name: '', email: 'bad', mobile: '12' });
  assert.equal(res.status, 422);
  assert.match(res.text, /field__error/);
  assert.equal(await activeCount(id), 0);
});

test('register: one active registration per email per event (case-insensitive)', async () => {
  const { id } = await createEvent();
  const p = person();
  assert.equal((await register(id, p)).res.status, 303);
  const again = await register(id, { ...p, email: p.email.toUpperCase(), full_name: 'Someone Else' });
  assert.equal(again.res.status, 409);
  assert.match(again.res.text, /already registered/i);
  assert.equal(await activeCount(id), 1);
});

test('register: a cancelled registration does not block registering again', async () => {
  const { id } = await createEvent();
  const p = person();
  await register(id, p);
  await pool.query("UPDATE registrations SET status = 'cancelled', cancelled_at = now() WHERE event_id = $1", [id]);
  assert.equal((await register(id, p)).res.status, 303);
  assert.equal(await activeCount(id), 1);
});

test('register: full event offers the waitlist; joining waitlists without a QR', async () => {
  const { id, prefix } = await createEvent({ capacity: 2 });
  await insertRegistration(id, prefix, 'confirmed');
  await insertRegistration(id, prefix, 'checked_in');
  await insertRegistration(id, prefix, 'cancelled'); // does not count
  await insertRegistration(id, prefix, 'waitlisted'); // does not count

  const page = await (await visitor(app, `/events/${id}`)).agent.get(`/events/${id}`);
  assert.match(page.text, /Join the waitlist/i);

  const full = await register(id, person());
  assert.equal(full.res.status, 409);
  assert.match(full.res.text, /full/i);

  const p = person();
  const wl = await register(id, p, 'waitlist');
  assert.equal(wl.res.status, 303);
  const ticket = await wl.agent.get(wl.res.headers.location!);
  assert.match(ticket.text, /#2/); // second in line
  assert.doesNotMatch(ticket.text, /class="ticket__qr/);
  assert.equal(await activeCount(id), 2);
});

test('register: draft, closed and ended events refuse registrations', async () => {
  const draft = await createEvent({ status: 'draft' });
  const { agent, csrf } = await visitor(app);
  assert.equal((await agent.get(`/events/${draft.id}`)).status, 404);
  assert.equal((await agent.post(`/events/${draft.id}/register`).type('form').send({ _csrf: csrf, ...person() })).status, 404);

  // Closed events are hidden from the public site entirely.
  const closed = await createEvent({ status: 'closed' });
  assert.equal((await agent.post(`/events/${closed.id}/register`).type('form').send({ _csrf: csrf, ...person() })).status, 404);
  assert.equal(await activeCount(closed.id), 0);

  const ended = await createEvent({ startsAt: new Date(Date.now() - 5 * 3600_000), endsAt: new Date(Date.now() - 3600_000) });
  assert.equal((await agent.post(`/events/${ended.id}/register`).type('form').send({ _csrf: csrf, ...person() })).status, 409);
});

test('concurrency: 12 people race for the last spot — exactly one gets it', async () => {
  const { id, prefix } = await createEvent({ capacity: 5 });
  for (let i = 0; i < 4; i++) await insertRegistration(id, prefix, 'confirmed');
  const results = await Promise.all(Array.from({ length: 12 }, () => registerAttendee(id, person())));
  assert.equal(results.filter((r) => r.outcome === 'confirmed').length, 1);
  assert.equal(results.filter((r) => r.outcome === 'full').length, 11);
  assert.equal(await activeCount(id), 5);
});

test('concurrency: 20 parallel registrations into capacity 7 never overbook', async () => {
  const { id } = await createEvent({ capacity: 7 });
  const results = await Promise.all(Array.from({ length: 20 }, () => registerAttendee(id, person(), { joinWaitlist: true })));
  assert.equal(results.filter((r) => r.outcome === 'confirmed').length, 7);
  assert.equal(results.filter((r) => r.outcome === 'waitlisted').length, 13);
  assert.equal(await activeCount(id), 7);
});

test('concurrency: the same email submitted 5 times at once creates one registration', async () => {
  const { id } = await createEvent({ capacity: 50 });
  const p = person();
  const results = await Promise.all(Array.from({ length: 5 }, () => registerAttendee(id, p)));
  assert.equal(results.filter((r) => r.outcome === 'confirmed').length, 1);
  assert.equal(results.filter((r) => r.outcome === 'duplicate').length, 4);
});

test('find my ticket: needs code + matching email or mobile; same answer for every mismatch', async () => {
  const { id, prefix } = await createEvent();
  const reg = await insertRegistration(id, prefix, 'confirmed');
  const { agent, csrf } = await visitor(app);
  const ok = await agent.post('/tickets/find').type('form').send({ _csrf: csrf, code: reg.ticket_code.toLowerCase(), contact: reg.email });
  assert.equal(ok.status, 303);
  assert.equal(ok.headers.location, `/t/${reg.access_token}`);

  const wrongEmail = await agent.post('/tickets/find').type('form').send({ _csrf: csrf, code: reg.ticket_code, contact: 'other@example.com' });
  const wrongCode = await agent.post('/tickets/find').type('form').send({ _csrf: csrf, code: 'TA-0000-0000-0000-0000', contact: reg.email });
  assert.equal(wrongEmail.status, 404);
  assert.equal(wrongCode.status, 404);
  const msg = (t: string) => (/class="alert[^"]*"[^>]*>([\s\S]*?)<\/div>\s*<\/div>/.exec(t) || [])[1];
  assert.equal(msg(wrongEmail.text), msg(wrongCode.text));
});

test('attendee self-cancel: needs the registered email; releases the spot; QR stops working', async () => {
  const { id, prefix } = await createEvent({ capacity: 1 });
  const reg = await insertRegistration(id, prefix, 'confirmed');
  const { agent, csrf } = await visitor(app, `/t/${reg.access_token}`);

  const wrong = await agent.post(`/t/${reg.access_token}/cancel`).type('form').send({ _csrf: csrf, email: 'not-me@example.com' });
  assert.equal(wrong.status, 422);
  assert.equal(await activeCount(id), 1);

  const ok = await agent.post(`/t/${reg.access_token}/cancel`).type('form').send({ _csrf: csrf, email: reg.email.toUpperCase() });
  assert.equal(ok.status, 303);
  assert.equal(await activeCount(id), 0);
  const page = await agent.get(`/t/${reg.access_token}`);
  assert.match(page.text, /Cancelled/);
  assert.doesNotMatch(page.text, /class="ticket__qr/);
  assert.equal((await agent.get(`/t/${reg.access_token}/qr.png`)).status, 404);

  const { rows } = await pool.query("SELECT actor_label FROM audit_logs WHERE action = 'registration.cancelled' AND target_id = $1", [String(reg.id)]);
  assert.equal(rows[0].actor_label, 'Attendee (self-service)');
});

test('a checked-in ticket cannot be cancelled by the attendee', async () => {
  const { id, prefix } = await createEvent();
  const reg = await insertRegistration(id, prefix, 'checked_in');
  const { agent, csrf } = await visitor(app);
  assert.doesNotMatch((await agent.get(`/t/${reg.access_token}`)).text, /Cancel my registration/);
  const res = await agent.post(`/t/${reg.access_token}/cancel`).type('form').send({ _csrf: csrf, email: reg.email });
  assert.equal(res.status, 422);
  const { rows } = await pool.query('SELECT status FROM registrations WHERE id = $1', [reg.id]);
  assert.equal(rows[0].status, 'checked_in');
});

test('ticket links: unknown tokens are 404, QR PNG download works for confirmed tickets', async () => {
  const { id, prefix } = await createEvent();
  const reg = await insertRegistration(id, prefix, 'confirmed');
  const { agent } = await visitor(app);
  assert.equal((await agent.get('/t/not-a-real-token')).status, 404);
  const png = await agent.get(`/t/${reg.access_token}/qr.png`);
  assert.equal(png.status, 200);
  assert.equal(png.headers['content-type'], 'image/png');
});
