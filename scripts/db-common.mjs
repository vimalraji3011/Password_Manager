/** Shared by the seed and migration scripts, which run outside Next.js. */
import { promises as fs } from 'node:fs';
import path from 'node:path';
import pg from 'pg';
import { SCHEMA } from '../lib/db-schema.ts';

/** Minimal .env loader; the real environment and the first file win. */
export async function loadEnv() {
  for (const file of ['.env.local', '.env']) {
    let text;
    try {
      text = await fs.readFile(path.join(process.cwd(), file), 'utf8');
    } catch {
      continue;
    }
    for (const line of text.split(/\r?\n/)) {
      const match = /^\s*([A-Z0-9_]+)\s*=\s*(.*?)\s*$/i.exec(line);
      if (!match || process.env[match[1]] !== undefined) continue;
      process.env[match[1]] = match[2].replace(/^["']|["']$/g, '');
    }
  }
}

export async function connect() {
  const url = process.env.DATABASE_URL || process.env.POSTGRES_URL;
  if (!url) {
    console.error(
      '\nDATABASE_URL is not set. Add it to .env.local, for example:\n' +
        '  DATABASE_URL=postgres://postgres:yourpassword@localhost:5432/password_manager\n',
    );
    process.exit(1);
  }
  const local = /@(localhost|127\.0\.0\.1|\[::1\])[:/]/.test(url) || /\bsslmode=disable\b/.test(url);
  const client = new pg.Client({
    connectionString: url,
    ssl: local ? false : { rejectUnauthorized: false },
  });
  await client.connect();
  await client.query(SCHEMA);
  return client;
}

/** Insert plain objects whose keys are column names. */
export async function insertRows(client, table, rows) {
  for (const row of rows) {
    const columns = Object.keys(row).filter((column) => row[column] !== undefined);
    await client.query(
      `INSERT INTO ${table} (${columns.join(', ')})
       VALUES (${columns.map((_, i) => `$${i + 1}`).join(', ')})`,
      columns.map((column) => row[column]),
    );
  }
}

/** After inserting explicit ids, move each identity sequence past them. */
export async function resetSequences(client) {
  for (const table of ['users', 'organizations', 'sources', 'audit_log', 'reset_requests']) {
    await client.query(
      `SELECT setval(pg_get_serial_sequence('${table}', 'id'),
                     COALESCE(MAX(id), 0) + 1, false) FROM ${table}`,
    );
  }
}

export async function wipe(client) {
  await client.query(
    `TRUNCATE users, organizations, sources, user_source_access, user_sessions,
              audit_log, reset_requests, rate_limits RESTART IDENTITY CASCADE`,
  );
}
