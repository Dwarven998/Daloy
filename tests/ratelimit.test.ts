import { after, before, test } from 'node:test';
import assert from 'node:assert/strict';
import { createEvent, insertRegistration, makeApp, pool, resetDatabase, signIn, visitor } from './helpers';

before(() => resetDatabase());
after(() => pool.end());

test('ticket lookup is rate limited', async () => {
  const app = makeApp({ rateLimits: { lookup: { limit: 3 } } });
  const { agent, csrf } = await visitor(app);
  const statuses: number[] = [];
  for (let i = 0; i < 5; i++) {
    const res = await agent.post('/tickets/find').type('form').send({ _csrf: csrf, code: `TA-0000-0000-0000-000${i}`, contact: 'x@example.com' });
    statuses.push(res.status);
  }
  assert.deepEqual(statuses, [404, 404, 404, 429, 429]);
});

test('staff sign-in is rate limited per username; successful sign-ins do not count', async () => {
  const app = makeApp({ rateLimits: { login: { limit: 3 } } });
  const { agent, csrf } = await visitor(app, '/staff/login');
  const tries: number[] = [];
  for (let i = 0; i < 4; i++) {
    tries.push((await agent.post('/staff/login').type('form').send({ _csrf: csrf, username: 'doorstaff', password: 'nope' })).status);
  }
  assert.deepEqual(tries, [401, 401, 401, 429]);
  const res = await agent.post('/staff/login').type('form').send({ _csrf: csrf, username: 'doorstaff', password: 'DoorStaff@2026' });
  assert.equal(res.status, 429, 'locked out even with the right password until the window ends');
  // Another username from the same device is unaffected.
  const other = await agent.post('/staff/login').type('form').send({ _csrf: csrf, username: 'organizer', password: 'Organizer@2026' });
  assert.equal(other.status, 303);
});

test('check-in scanning is rate limited per staff member', async () => {
  const app = makeApp({ rateLimits: { checkIn: { limit: 2 } } });
  const door = await signIn(app, 'doorstaff');
  const { id, prefix } = await createEvent();
  const reg = await insertRegistration(id, prefix, 'confirmed');
  const codes = ['bogus-1', 'bogus-2', reg.ticket_code];
  const statuses: number[] = [];
  for (const code of codes) {
    statuses.push((await door.agent.post('/staff/api/check-in').set('X-CSRF-Token', door.csrf).send({ eventId: id, code })).status);
  }
  assert.deepEqual(statuses, [200, 200, 429]);
});

test('registration and cancellation endpoints are rate limited', async () => {
  const app = makeApp({ rateLimits: { register: { limit: 1 }, cancel: { limit: 1 } } });
  const { id } = await createEvent();
  const { agent, csrf } = await visitor(app);
  const bad = { _csrf: csrf, full_name: '', email: '', mobile: '' };
  assert.equal((await agent.post(`/events/${id}/register`).type('form').send(bad)).status, 422);
  assert.equal((await agent.post(`/events/${id}/register`).type('form').send(bad)).status, 429);
  assert.equal((await agent.post('/t/whatever/cancel').type('form').send({ _csrf: csrf, email: 'a@b.co' })).status, 404);
  assert.equal((await agent.post('/t/whatever/cancel').type('form').send({ _csrf: csrf, email: 'a@b.co' })).status, 429);
});
