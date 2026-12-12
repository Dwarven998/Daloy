import { after, before, test } from 'node:test';
import assert from 'node:assert/strict';
import { createEvent, insertRegistration, makeApp, pool, registrationStatus, resetDatabase, signIn, type Agent } from './helpers';
import { addDaysKey, fromManilaLocal, manilaDateKey } from '../src/shared/lib/time';

const app = makeApp();
let door: { agent: Agent; csrf: string };

before(async () => {
  await resetDatabase();
  door = await signIn(app, 'doorstaff');
});
after(() => pool.end());

const scan = (eventId: number, code: string, who = door) =>
  who.agent.post('/staff/api/check-in').set('X-CSRF-Token', who.csrf).set('Accept', 'application/json').send({ eventId, code });

test('confirmed ticket checks in; second scan says "Already checked in" with the original time', async () => {
  const { id, prefix } = await createEvent();
  const reg = await insertRegistration(id, prefix, 'confirmed');

  const first = await scan(id, reg.ticket_code);
  assert.equal(first.status, 200);
  assert.equal(first.body.type, 'success');
  assert.equal(first.body.attendee.name, reg.full_name);
  assert.equal(first.body.counter.checked_in, 1);

  const second = await scan(id, reg.ticket_code.toLowerCase());
  assert.equal(second.body.type, 'already');
  assert.equal(second.body.tone, 'warning');
  assert.equal(second.body.checkedInAtLabel, first.body.checkedInAtLabel);
  assert.match(second.body.checkedInAtLabel, /\d{1,2}:\d{2} (AM|PM)/);
  assert.equal(second.body.checkedInBy, 'Danilo Door');
  assert.equal(await registrationStatus(reg.id), 'checked_in');
});

test('concurrency: the same ticket scanned on 8 devices at once checks in exactly once', async () => {
  const { id, prefix } = await createEvent();
  const reg = await insertRegistration(id, prefix, 'confirmed');
  const organizer = await signIn(app, 'organizer');
  const results = await Promise.all(Array.from({ length: 8 }, (_, i) => scan(id, reg.ticket_code, i % 2 ? organizer : door)));
  const types = results.map((r) => r.body.type);
  assert.equal(types.filter((t) => t === 'success').length, 1, types.join(','));
  assert.equal(types.filter((t) => t === 'already').length, 7);
  const { rows } = await pool.query("SELECT count(*)::int AS n FROM audit_logs WHERE action = 'checkin.success' AND target_id = $1", [String(reg.id)]);
  assert.equal(rows[0].n, 1);
});

test('waitlisted, cancelled, other-event, unknown and forged codes are refused', async () => {
  const { id, prefix } = await createEvent();
  const other = await createEvent();
  const waitlisted = await insertRegistration(id, prefix, 'waitlisted');
  const cancelled = await insertRegistration(id, prefix, 'cancelled');
  const otherReg = await insertRegistration(other.id, other.prefix, 'confirmed');

  assert.equal((await scan(id, waitlisted.ticket_code)).body.type, 'waitlisted');
  assert.equal((await scan(id, cancelled.ticket_code)).body.type, 'cancelled');
  const wrongEvent = await scan(id, otherReg.ticket_code);
  assert.equal(wrongEvent.body.type, 'invalid');
  assert.equal(wrongEvent.body.reason, 'other_event');
  assert.equal((await scan(id, 'TA-0000-0000-0000-0000')).body.reason, 'unrecognised');
  assert.equal((await scan(id, 'hello world')).body.type, 'invalid');
  assert.equal(await registrationStatus(waitlisted.id), 'waitlisted');
  assert.equal(await registrationStatus(otherReg.id), 'confirmed');
});

test('check-in only works on the event day (Asia/Manila)', async () => {
  const future = addDaysKey(manilaDateKey(new Date()), 3);
  const { id, prefix } = await createEvent({ startsAt: fromManilaLocal(future, '09:00')!, endsAt: fromManilaLocal(future, '17:00')! });
  const reg = await insertRegistration(id, prefix, 'confirmed');
  const res = await scan(id, reg.ticket_code);
  assert.equal(res.body.type, 'not_event_day');
  assert.equal(await registrationStatus(reg.id), 'confirmed');
});

test('undo check-in: ticket becomes valid again, is audited, and can be scanned again', async () => {
  const { id, prefix } = await createEvent();
  const reg = await insertRegistration(id, prefix, 'confirmed');
  await scan(id, reg.ticket_code);

  const undo = await door.agent.post(`/staff/api/registrations/${reg.id}/undo-check-in`).set('X-CSRF-Token', door.csrf);
  assert.equal(undo.status, 200);
  assert.equal(undo.body.counter.checked_in, 0);
  assert.equal(await registrationStatus(reg.id), 'confirmed');

  const { rows } = await pool.query("SELECT staff_user_id, details FROM audit_logs WHERE action = 'checkin.undone' AND target_id = $1", [String(reg.id)]);
  assert.equal(rows.length, 1);
  assert.ok(rows[0].details.original_checked_in_at);

  assert.equal((await scan(id, reg.ticket_code)).body.type, 'success');
  // Undoing something that isn't checked in is refused.
  await door.agent.post(`/staff/api/registrations/${reg.id}/undo-check-in`).set('X-CSRF-Token', door.csrf);
  const again = await door.agent.post(`/staff/api/registrations/${reg.id}/undo-check-in`).set('X-CSRF-Token', door.csrf);
  assert.equal(again.status, 400);
});

test('no-JavaScript fallback: manual form posts and renders the result', async () => {
  const { id, prefix } = await createEvent();
  const reg = await insertRegistration(id, prefix, 'confirmed');
  const res = await door.agent.post('/staff/check-in').type('form').send({ _csrf: door.csrf, event_id: id, code: reg.ticket_code });
  assert.equal(res.status, 200);
  assert.match(res.text, /result--success/);
  assert.match(res.text, /Checked in/);
});

test('live counter endpoint reports counts and recent check-ins', async () => {
  const { id, prefix } = await createEvent({ capacity: 9 });
  const a = await insertRegistration(id, prefix, 'confirmed');
  await insertRegistration(id, prefix, 'confirmed');
  await insertRegistration(id, prefix, 'waitlisted');
  await scan(id, a.ticket_code);
  const res = await door.agent.get(`/staff/api/events/${id}/check-in-status`);
  assert.deepEqual(res.body.counter, { capacity: 9, checked_in: 1, registered: 2, waitlisted: 1 });
  assert.equal(res.body.recent[0].name, a.full_name);
});
