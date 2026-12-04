import 'server-only';
import { Pool, type PoolClient, type QueryResultRow } from 'pg';
import { SCHEMA } from '@/lib/db-schema';

/** The PostgreSQL connection pool and the few helpers everything else uses. */

// Kept on globalThis so dev-mode hot reload does not open a new pool each time.
const globals = globalThis as unknown as { opmPool?: Pool; opmSchema?: Promise<void> };

function connectionString(): string {
  const url = process.env.DATABASE_URL ?? process.env.POSTGRES_URL;
  if (!url) {
    throw new Error('DATABASE_URL is not set. Add your PostgreSQL connection string to .env.local.');
  }
  return url;
}

function getPool(): Pool {
  if (globals.opmPool) return globals.opmPool;

  const url = connectionString();
  // A local server normally has no TLS; remote ones are always encrypted.
  const local = /@(localhost|127\.0\.0\.1|\[::1\])[:/]/.test(url) || /\bsslmode=disable\b/.test(url);

  const pool = new Pool({
    connectionString: url,
    max: Number(process.env.DATABASE_POOL_MAX) || 5,
    connectionTimeoutMillis: 10_000,
    ssl: local ? false : { rejectUnauthorized: false },
  });
  pool.on('error', (error) => console.error('[db] idle client error', error));

  globals.opmPool = pool;
  return pool;
}

/** Create any missing tables, once per process. */
function ensureSchema(): Promise<void> {
  globals.opmSchema ??= getPool()
    .query(SCHEMA)
    .then(() => undefined)
    .catch((error: unknown) => {
      globals.opmSchema = undefined; // let a later request retry
      throw error;
    });
  return globals.opmSchema;
}

export async function query<R extends QueryResultRow = QueryResultRow>(
  text: string,
  params: unknown[] = [],
): Promise<R[]> {
  await ensureSchema();
  return (await getPool().query<R>(text, params)).rows;
}

export async function transaction<T>(work: (client: PoolClient) => Promise<T>): Promise<T> {
  await ensureSchema();
  const client = await getPool().connect();
  try {
    await client.query('BEGIN');
    const result = await work(client);
    await client.query('COMMIT');
    return result;
  } catch (error) {
    await client.query('ROLLBACK');
    throw error;
  } finally {
    client.release();
  }
}
