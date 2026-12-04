#!/usr/bin/env node
/**
 * One-time import of the old JSON datastore (data/*.json) into PostgreSQL.
 * Ids, password hashes and encrypted credentials are carried over unchanged, so
 * MASTER_ENCRYPTION_KEY must stay the same. The JSON files are only read.
 *
 * Usage:
 *   npm run db:migrate
 *   npm run db:migrate -- --force    empty the database first
 */
import { promises as fs } from 'node:fs';
import path from 'node:path';
import { connect, insertRows, loadEnv, resetSequences, wipe } from './db-common.mjs';

const FORCE = process.argv.includes('--force');

async function readFile(name) {
  try {
    return JSON.parse(await fs.readFile(path.join(process.cwd(), 'data', name), 'utf8'));
  } catch (error) {
    if (error.code === 'ENOENT') return [];
    throw new Error(`Could not read data/${name}: ${error.message}`);
  }
}

async function main() {
  await loadEnv();
  const [users, organizations, sources, audit, resets] = await Promise.all(
    ['users', 'organizations', 'sources', 'audit', 'reset-requests'].map((n) => readFile(`${n}.json`)),
  );
  if (users.length === 0) {
    console.log('\ndata/users.json has no accounts. Use `npm run seed` instead.\n');
    return;
  }

  const client = await connect();
  try {
    const { rows } = await client.query('SELECT count(*)::int AS count FROM users');
    if (rows[0].count > 0 && !FORCE) {
      console.log('\nThe database already has accounts; nothing was changed. Pass --force to replace them.\n');
      return;
    }

    await client.query('BEGIN');
    if (FORCE) await wipe(client);

    await insertRows(client, 'users', users.map((u) => ({
      id: u.id, name: u.name, email: u.email, mobile: u.mobile ?? '',
      password_hash: u.passwordHash, password_kdf: u.passwordKdf, role: u.role,
      must_change_password: u.mustChangePassword ?? false, last_login: u.lastLogin,
      created_at: u.createdAt, updated_at: u.updatedAt,
    })));

    await insertRows(client, 'organizations', organizations.map((o) => ({
      id: o.id, name: o.name, description: o.description ?? '',
      created_at: o.createdAt, updated_at: o.updatedAt, updated_by: o.updatedBy,
    })));

    // Foreign keys: skip (and report) records whose parent no longer exists.
    const orgIds = new Set(organizations.map((o) => o.id));
    const keptSources = sources.filter((s) => orgIds.has(s.organizationId));
    await insertRows(client, 'sources', keptSources.map((s) => ({
      id: s.id, organization_id: s.organizationId, source: s.source, username: s.username,
      password: JSON.stringify(s.password), url: s.url ?? '', notes: s.notes ?? '',
      created_at: s.createdAt, updated_at: s.updatedAt, updated_by: s.updatedBy,
    })));

    await insertRows(client, 'audit_log', audit.map((a) => ({
      id: a.id, user_id: a.userId, user_name: a.userName, user_email: a.userEmail,
      action: a.action, organization_id: a.organizationId, organization: a.organization,
      source_id: a.sourceId, source: a.source, detail: a.detail, ip: a.ip,
      user_agent: a.userAgent, created_at: a.createdAt,
    })));

    const userIds = new Set(users.map((u) => u.id));
    const keptResets = resets.filter((r) => userIds.has(r.userId));
    await insertRows(client, 'reset_requests', keptResets.map((r) => ({
      id: r.id, kind: r.kind, user_id: r.userId, user_name: r.userName, user_email: r.userEmail,
      status: r.status, reason: r.reason, token_hash: r.tokenHash, expires_at: r.expiresAt,
      attempts: r.attempts ?? 0, requested_at: r.requestedAt, decided_at: r.decidedAt,
      decided_by: r.decidedBy, completed_at: r.completedAt,
    })));

    await resetSequences(client);
    await client.query('COMMIT');

    console.log(`
Imported into PostgreSQL:
  users           ${users.length}
  organizations   ${organizations.length}
  sources         ${keptSources.length}  (skipped ${sources.length - keptSources.length} orphaned)
  audit entries   ${audit.length}
  reset requests  ${keptResets.length}  (skipped ${resets.length - keptResets.length} orphaned)

Non-admin accounts have no source access yet. Assign it under User management.
`);
  } catch (error) {
    await client.query('ROLLBACK').catch(() => {});
    throw error;
  } finally {
    await client.end();
  }
}

main().catch((error) => {
  console.error('\nMigration failed:', error.message);
  process.exit(1);
});
