import './env';
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { generateTicketCode, parseTicketCode, prefixFromTitle } from '../src/shared/lib/tickets';
import { isValidEmail, normalizeMobile, validateRegistration } from '../src/shared/lib/validation';
import { formatDateTime, formatTime, fromManilaLocal, manilaDateKey } from '../src/shared/lib/time';
import { pool } from '../src/shared/db/pool';

test.after(() => pool.end());

test('ticket codes: format, uniqueness and signature check', () => {
  const codes = new Set(Array.from({ length: 2000 }, () => generateTicketCode('CDM')));
  assert.equal(codes.size, 2000, 'no collisions in 2000 codes');
  for (const code of [...codes].slice(0, 50)) {
    assert.match(code, /^CDM-[0-9A-HJKMNP-TV-Z]{4}-[0-9A-HJKMNP-TV-Z]{4}-[0-9A-HJKMNP-TV-Z]{4}-[0-9A-HJKMNP-TV-Z]{4}$/);
    assert.equal(parseTicketCode(code), code);
  }
});

test('ticket codes: typed variants normalise, forged codes are rejected', () => {
  const code = generateTicketCode('UXW');
  assert.equal(parseTicketCode(code.toLowerCase()), code, 'lower case');
  assert.equal(parseTicketCode(`  ${code.replace(/-/g, ' ')} `), code, 'spaces instead of dashes');
  // Change one character of the random part: the check fails.
  const chars = code.split('');
  chars[5] = chars[5] === 'A' ? 'B' : 'A';
  assert.equal(parseTicketCode(chars.join('')), null, 'edited code');
  assert.equal(parseTicketCode('CDM-0000-0000-0000-0000'), null, 'made-up code');
  assert.equal(parseTicketCode('1'), null, 'sequential id');
  assert.equal(parseTicketCode(''), null);
  assert.equal(parseTicketCode(code, 'a-different-secret'), null, 'signed with another secret');
});

test('ticket prefix from title', () => {
  assert.equal(prefixFromTitle('Cebu Dev Meetup 2026'), 'CDM');
  assert.match(prefixFromTitle('x'), /^[A-Z]{2,4}$/);
});

test('mobile numbers: PH formats normalise to 09XXXXXXXXX', () => {
  assert.equal(normalizeMobile('09171234567'), '09171234567');
  assert.equal(normalizeMobile('+63 917 123 4567'), '09171234567');
  assert.equal(normalizeMobile('63-917-123-4567'), '09171234567');
  assert.equal(normalizeMobile('(0917) 123-4567'), '09171234567');
  for (const bad of ['0917 123 456', '02 8123 4567', '+1 917 123 4567']) {
    assert.ok(validateRegistration({ full_name: 'Al Cruz', email: 'a@b.co', mobile: bad }).errors.mobile, bad);
  }
});

test('registration validation', () => {
  assert.equal(isValidEmail('maria@example.com'), true);
  assert.equal(isValidEmail('maria@'), false);
  const bad = validateRegistration({ full_name: ' ', email: 'nope', mobile: '123' });
  assert.ok(bad.errors.full_name && bad.errors.email && bad.errors.mobile);
  const ok = validateRegistration({ full_name: '  Maria   Santos ', email: ' Maria@Example.COM ', mobile: '+639171234567' });
  assert.deepEqual(ok.errors, {});
  assert.equal(ok.values.full_name, 'Maria Santos');
  assert.equal(ok.values.email, 'maria@example.com');
  assert.equal(ok.values.mobile, '09171234567');
});

test('times are Asia/Manila with 12-hour AM/PM', () => {
  const d = fromManilaLocal('2026-03-14', '18:30')!;
  assert.equal(d.toISOString(), '2026-03-14T10:30:00.000Z');
  assert.equal(formatTime(d), '6:30 PM');
  assert.match(formatDateTime(d), /Mar 14, 2026.*6:30 PM/);
  // 11:30 PM UTC is already the next day in Cebu.
  assert.equal(manilaDateKey(new Date('2026-03-14T23:30:00Z')), '2026-03-15');
});
