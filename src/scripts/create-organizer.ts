// Creates an organizer account with a random password, printed once.
// Use this for a real deployment instead of the demo seed, whose passwords are public.
// Usage: npm run create-organizer -- <username> "<Full name>"
import crypto from 'node:crypto';
import { pool } from '../shared/db/pool';
import { hashPassword } from '../shared/lib/passwords';

async function main(): Promise<void> {
  const [username = '', name = ''] = process.argv.slice(2);
  if (!/^[a-z0-9._-]{3,32}$/.test(username) || name.trim().length < 2) {
    throw new Error('Usage: npm run create-organizer -- <username> "<Full name>"');
  }
  const password = `${crypto.randomBytes(12).toString('base64url')}-A1`;
  await pool.query("INSERT INTO staff_users (name, username, password_hash, role) VALUES ($1, $2, $3, 'organizer')", [
    name.trim(),
    username,
    await hashPassword(password),
  ]);
  console.log(`Organizer created.\n  Username: ${username}\n  Password: ${password}\nSave it now; it is not stored anywhere. Change it under Settings after signing in.`);
}

main()
  .catch((err: Error & { code?: string }) => {
    console.error(err.code === '23505' ? 'That username is already taken.' : err.message);
    process.exitCode = 1;
  })
  .finally(() => pool.end());
