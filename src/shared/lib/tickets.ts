// Ticket codes are unguessable and self-authenticating.
//
//   CDM-7K3P-9QX2-M4TA-H8C2
//   ^^^ ^^^^^^^^^^^^^^ ^^^^
//    |        |         └ 4-char check: HMAC-SHA256(secret, prefix + random), first 20 bits
//    |        └ 12 random chars from crypto.randomBytes (60 bits of entropy)
//    └ event prefix (2–4 letters, e.g. Cebu Dev Meetup -> CDM)
//
// * The random part comes from a CSPRNG, so codes are not sequential or predictable.
// * The HMAC check means an edited or made-up code is rejected before it reaches
//   the database; forging one requires the server secret.
// * The QR code contains only this code: no name, email, or mobile number.
import crypto from 'node:crypto';
import config from '../config';

// Crockford base32: no I, L, O, U, so codes are easy to read aloud and type.
export const ALPHABET = '0123456789ABCDEFGHJKMNPQRSTVWXYZ';
const RANDOM_LEN = 12;
const CHECK_LEN = 4;

function encodeBase32(bytes: Uint8Array, length: number): string {
  let bits = 0;
  let value = 0;
  let out = '';
  for (const byte of bytes) {
    value = (value << 8) | byte;
    bits += 8;
    while (bits >= 5 && out.length < length) {
      out += ALPHABET[(value >>> (bits - 5)) & 31];
      bits -= 5;
    }
    value &= (1 << bits) - 1;
  }
  return out;
}

function checkChars(prefix: string, random: string, secret: string = config.ticketHmacSecret): string {
  const mac = crypto.createHmac('sha256', secret).update(`ticket:${prefix}:${random}`).digest();
  return encodeBase32(mac, CHECK_LEN);
}

function format(prefix: string, random: string, check: string): string {
  return `${prefix}-${random.slice(0, 4)}-${random.slice(4, 8)}-${random.slice(8, 12)}-${check}`;
}

/** Generates a new signed ticket code for an event prefix. */
export function generateTicketCode(prefix: string): string {
  const random = encodeBase32(crypto.randomBytes(8), RANDOM_LEN); // 64 bits read, 60 used
  return format(prefix, random, checkChars(prefix, random));
}

/**
 * Normalizes user/scanner input into canonical form and verifies its signature.
 * Accepts lower case, spaces, and missing dashes; maps look-alikes (O->0, I/L->1).
 * Returns the canonical code, or null when the code is malformed or forged.
 */
export function parseTicketCode(input: unknown, secret: string = config.ticketHmacSecret): string | null {
  if (typeof input !== 'string') return null;
  let s = input.trim();
  if (!s || s.length > 64) return null;
  // Tolerate a scanned value like "…/CODE" by taking the last path segment.
  s = s.split(/[/?#=]/).pop() ?? '';
  s = s.toUpperCase().replace(/[\s-]/g, '');
  const match = /^([A-Z]{2,4})([0-9A-Z]{16})$/.exec(s);
  if (!match) return null;
  const prefix = match[1];
  const body = match[2].replace(/O/g, '0').replace(/[IL]/g, '1');
  if (body.includes('U')) return null;
  const random = body.slice(0, RANDOM_LEN);
  const check = body.slice(RANDOM_LEN);
  const expected = checkChars(prefix, random, secret);
  if (!crypto.timingSafeEqual(Buffer.from(check), Buffer.from(expected))) return null;
  return format(prefix, random, check);
}

/** Long random bearer token used in private ticket-page links (/t/<token>). */
export function generateAccessToken(): string {
  return crypto.randomBytes(24).toString('base64url');
}

const STOP_WORDS = new Set(['THE', 'OF', 'AND', 'A', 'AN', 'FOR', 'IN', 'ON', 'AT', 'TO']);

/** Derives a 2–4 letter ticket prefix from an event title. */
export function prefixFromTitle(title: string): string {
  const words = String(title || '')
    .toUpperCase()
    .replace(/[^A-Z\s]/g, ' ')
    .split(/\s+/)
    .filter((w) => w && !STOP_WORDS.has(w));
  let prefix = words.slice(0, 4).map((w) => w[0]).join('');
  if (prefix.length < 2) prefix = (words[0] || 'EVENT').slice(0, 3);
  if (prefix.length < 2) prefix = 'EV';
  return prefix.slice(0, 4);
}
