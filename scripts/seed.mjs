#!/usr/bin/env node
import bcrypt from 'bcryptjs';
import { connect, insertRows, loadEnv, resetSequences, wipe } from './db-common.mjs';

/**
 * Creates the first admin account in PostgreSQL (and the tables, if missing).
 * Nothing is hard-coded: the account details come from SEED_ADMIN_* in
 * .env.local, and SEED_VIEWER_* optionally adds a viewer. Organizations and
 * credentials are never seeded — create them in the app; they live in the DB.
 *
 * Refuses to touch a database that already has accounts unless `--force`.
 *
 * Usage:
 *   npm run seed
 *   npm run seed -- --force        wipe everything and recreate the accounts
 */

const FORCE = process.argv.includes('--force');

function readAccount(role, required) {
  const prefix = `SEED_${role.toUpperCase()}`;
  const get = (field) => process.env[`${prefix}_${field}`]?.trim();
  const account = {
    role,
    name: get('NAME'),
    email: get('EMAIL')?.toLowerCase(),
    mobile: get('MOBILE') ?? '',
    password: process.env[`${prefix}_PASSWORD`],
  };
  if (!required && !account.email && !account.password) return null;

  const missing = ['NAME', 'EMAIL', 'PASSWORD'].filter(
    (field) => !(field === 'PASSWORD' ? account.password : get(field)),
  );
  if (missing.length) {
    console.error(`\nMissing in .env.local: ${missing.map((f) => `${prefix}_${f}`).join(', ')}\n`);
    process.exit(1);
  }
  return account;
}

async function main() {
  await loadEnv();
  const accounts = [readAccount('admin', true), readAccount('viewer', false)].filter(Boolean);
  const client = await connect();

  try {
    const { rows } = await client.query('SELECT count(*)::int AS count FROM users');
    if (rows[0].count > 0 && !FORCE) {
      console.log(
        `\nThe database already holds ${rows[0].count} account(s) — nothing was changed.\n` +
          'Pass --force to wipe and recreate it:  npm run seed -- --force\n',
      );
      return;
    }

    await client.query('BEGIN');
    await wipe(client);

    for (const [index, account] of accounts.entries()) {
      // No password_kdf: the first sign-in upgrades the account to browser-side derivation.
      await insertRows(client, 'users', [{
        id: index + 1,
        name: account.name,
        email: account.email,
        mobile: account.mobile,
        password_hash: await bcrypt.hash(account.password, 12),
        role: account.role,
      }]);
    }

    await resetSequences(client);
    await client.query('COMMIT');

    console.log('\nDatabase ready. Accounts created:');
    for (const a of accounts) console.log(`  ${a.role.padEnd(6)} ${a.email}`);
    console.log('\nSign in with the passwords from .env.local, then change them.\n');
  } catch (error) {
    await client.query('ROLLBACK').catch(() => {});
    throw error;
  } finally {
    await client.end();
  }
}

main().catch((error) => {
  console.error('\nSeeding failed:', error);
  process.exit(1);
});
