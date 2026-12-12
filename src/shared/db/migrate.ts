// Applies SQL files in db/migrations in filename order, once each.
// Usage: npm run migrate
import fs from 'node:fs';
import path from 'node:path';
import type { Pool } from 'pg';

// Works from both src/db (tsx) and dist/db (compiled).
const MIGRATIONS_DIR = path.join(__dirname, '..', '..', '..', 'db', 'migrations');

export async function migrate(pool: Pool, { log = console.log }: { log?: (msg: string) => void } = {}): Promise<number> {
  await pool.query(`
    CREATE TABLE IF NOT EXISTS schema_migrations (
      filename   text PRIMARY KEY,
      applied_at timestamptz NOT NULL DEFAULT now()
    )`);
  const { rows } = await pool.query<{ filename: string }>('SELECT filename FROM schema_migrations');
  const applied = new Set(rows.map((r) => r.filename));
  const files = fs.readdirSync(MIGRATIONS_DIR).filter((f) => f.endsWith('.sql')).sort();

  let count = 0;
  for (const file of files) {
    if (applied.has(file)) continue;
    const sql = fs.readFileSync(path.join(MIGRATIONS_DIR, file), 'utf8');
    const client = await pool.connect();
    try {
      await client.query('BEGIN');
      await client.query(sql);
      await client.query('INSERT INTO schema_migrations (filename) VALUES ($1)', [file]);
      await client.query('COMMIT');
      log(`[migrate] applied ${file}`);
      count += 1;
    } catch (err) {
      await client.query('ROLLBACK');
      throw new Error(`Migration ${file} failed: ${(err as Error).message}`);
    } finally {
      client.release();
    }
  }
  if (count === 0) log('[migrate] database is up to date');
  return count;
}

if (require.main === module) {
  // eslint-disable-next-line @typescript-eslint/no-require-imports
  const { pool } = require('./pool') as typeof import('./pool');
  migrate(pool)
    .then(() => pool.end())
    .catch(async (err: Error) => {
      console.error(err.message);
      await pool.end();
      process.exit(1);
    });
}
