import { Pool, types, type PoolClient, type QueryResult, type QueryResultRow } from 'pg';
import config from '../config';

// Return BIGINT counts / ids as JS numbers (values here are far below 2^53).
types.setTypeParser(20, (v: string | null) => (v === null ? null : Number(v)));

export const pool = new Pool({
  connectionString: config.databaseUrl,
  ssl: config.databaseSsl ? { rejectUnauthorized: false } : undefined,
  max: config.isProduction ? 5 : 10,
  idleTimeoutMillis: 30_000,
  connectionTimeoutMillis: 10_000,
});

pool.on('error', (err) => {
  // An idle client errored (e.g. the server restarted). Log; the pool replaces it.
  console.error('[db] idle client error:', err.message);
});

/** Anything that can run a query: the pool or a transaction client. */
export type Queryable = Pick<PoolClient, 'query'> | Pick<Pool, 'query'>;

export function query<R extends QueryResultRow = any>(text: string, params?: unknown[]): Promise<QueryResult<R>> {
  return pool.query<R>(text, params);
}

/**
 * Runs fn(client) inside a transaction. Commits on success, rolls back on error.
 * All multi-step business operations (registration, promotion, cancellation,
 * check-in) go through this so their checks and writes are atomic.
 */
export async function transaction<T>(fn: (client: PoolClient) => Promise<T>): Promise<T> {
  const client = await pool.connect();
  try {
    await client.query('BEGIN');
    const result = await fn(client);
    await client.query('COMMIT');
    return result;
  } catch (err) {
    try {
      await client.query('ROLLBACK');
    } catch (rollbackErr) {
      console.error('[db] rollback failed:', (rollbackErr as Error).message);
    }
    throw err;
  } finally {
    client.release();
  }
}
