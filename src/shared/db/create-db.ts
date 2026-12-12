// Creates the application database (and the test database, if configured)
// when it does not exist yet. Usage: npm run db:create
import dotenv from 'dotenv';
import { Client } from 'pg';

dotenv.config({ quiet: true });

async function ensureDatabase(url: string): Promise<void> {
  const target = new URL(url);
  const dbName = decodeURIComponent(target.pathname.replace(/^\//, ''));
  if (!/^[a-zA-Z0-9_]+$/.test(dbName)) throw new Error(`Unsupported database name: ${dbName}`);

  const admin = new URL(url);
  admin.pathname = '/postgres';
  const client = new Client({ connectionString: admin.toString() });
  await client.connect();
  try {
    const { rowCount } = await client.query('SELECT 1 FROM pg_database WHERE datname = $1', [dbName]);
    if (rowCount) {
      console.log(`[db:create] database "${dbName}" already exists`);
    } else {
      // Identifiers cannot be parameterized; dbName is validated above.
      await client.query(`CREATE DATABASE "${dbName}"`);
      console.log(`[db:create] created database "${dbName}"`);
    }
  } finally {
    await client.end();
  }
}

async function main(): Promise<void> {
  const urls = [process.env.DATABASE_URL, process.env.TEST_DATABASE_URL].filter((u): u is string => Boolean(u));
  if (!urls.length) throw new Error('DATABASE_URL is not set. Copy .env.example to .env first.');
  for (const url of urls) await ensureDatabase(url);
}

main().catch((err: Error) => {
  console.error(`[db:create] ${err.message}`);
  process.exit(1);
});
