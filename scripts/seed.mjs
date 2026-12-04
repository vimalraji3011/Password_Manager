#!/usr/bin/env node
import { createCipheriv, randomBytes } from 'node:crypto';
import bcrypt from 'bcryptjs';
import { connect, insertRows, loadEnv, resetSequences, wipe } from './db-common.mjs';

/**
 * Bootstraps PostgreSQL with the two accounts the app ships with and a small set
 * of demo organizations and credentials. Refuses to touch a database that
 * already has accounts unless `--force` is passed.
 *
 * Usage:
 *   npm run seed
 *   npm run seed -- --force        recreate everything from scratch
 *   npm run seed -- --no-demo      accounts only, empty vault
 */

const FORCE = process.argv.includes('--force');
const NO_DEMO = process.argv.includes('--no-demo');

function getMasterKey() {
  const raw = process.env.MASTER_ENCRYPTION_KEY?.trim();
  if (!raw) {
    console.error(
      '\nMASTER_ENCRYPTION_KEY is not set.\n' +
        'Run `npm run genkey`, put the values in .env.local, then seed again.\n',
    );
    process.exit(1);
  }
  const key = /^[0-9a-f]{64}$/i.test(raw) ? Buffer.from(raw, 'hex') : Buffer.from(raw, 'base64');
  if (key.length !== 32) {
    console.error('\nMASTER_ENCRYPTION_KEY must decode to 32 bytes. Run `npm run genkey`.\n');
    process.exit(1);
  }
  return key;
}

/** Mirrors `lib/crypto.ts` — same envelope shape, same algorithm. */
function encrypt(plaintext, key) {
  const iv = randomBytes(12);
  const cipher = createCipheriv('aes-256-gcm', key, iv);
  const data = Buffer.concat([cipher.update(plaintext, 'utf8'), cipher.final()]);
  return {
    v: 1,
    iv: iv.toString('base64'),
    tag: cipher.getAuthTag().toString('base64'),
    data: data.toString('base64'),
  };
}

/* -------------------------------------------------------------- *
 * Seeding
 * -------------------------------------------------------------- */

async function main() {
  await loadEnv();
  const key = getMasterKey();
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

    const accounts = ['admin', 'viewer'].map((role, index) => {
      const prefix = `SEED_${role.toUpperCase()}`;
      const fallback = role === 'admin' ? 'Admin' : 'Viewer';
      return {
        role,
        name: process.env[`${prefix}_NAME`] || (role === 'admin' ? 'System Admin' : 'Viewer'),
        email: (process.env[`${prefix}_EMAIL`] || `${role}@company.com`).toLowerCase(),
        mobile: process.env[`${prefix}_MOBILE`] || `987654321${index}`,
        password: process.env[`${prefix}_PASSWORD`] || `${fallback}@12345`,
      };
    });

    const now = new Date().toISOString();
    const demo = NO_DEMO
      ? { organizations: [], sources: [] }
      : buildDemoVault(accounts[0].name, now, key);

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

    await insertRows(client, 'organizations', demo.organizations.map((o) => ({
      id: o.id, name: o.name, description: o.description,
      created_at: o.createdAt, updated_at: o.updatedAt, updated_by: o.updatedBy,
    })));
    await insertRows(client, 'sources', demo.sources.map((x) => ({
      id: x.id, organization_id: x.organizationId, source: x.source, username: x.username,
      password: JSON.stringify(x.password), url: x.url, notes: x.notes,
      created_at: x.createdAt, updated_at: x.updatedAt, updated_by: x.updatedBy,
    })));

    await resetSequences(client);
    await client.query('COMMIT');

    console.log(`
Database ready.

  Admin   ${accounts[0].email}   ${accounts[0].password}
  Viewer  ${accounts[1].email}   ${accounts[1].password}

  Organizations: ${demo.organizations.length}
  Credentials:   ${demo.sources.length}

The viewer has no source access until you assign it under User management.
Change both passwords after the first sign-in.
`);
  } catch (error) {
    await client.query('ROLLBACK').catch(() => {});
    throw error;
  } finally {
    await client.end();
  }
}

function buildDemoVault(actor, now, key) {
  const organizations = [
    { id: 1, name: 'Aafiya', description: 'Primary operating company' },
    { id: 2, name: 'Netkathir', description: 'Engineering and infrastructure' },
    { id: 3, name: 'Corporate IT', description: 'Shared internal services' },
  ].map((org) => ({ ...org, createdAt: now, updatedAt: now, updatedBy: actor }));

  const raw = [
    [1, 'AWS', 'admin@company.com', 'https://aws.amazon.com', 'Root account. MFA enforced.'],
    [1, 'GitHub', 'devops@company.com', 'https://github.com', 'Organization owner.'],
    [1, 'Azure', 'admin@company.com', 'https://portal.azure.com', ''],
    [1, 'Gmail', 'info@company.com', 'https://mail.google.com', 'Shared inbox.'],
    [2, 'Cloudflare', 'infra@company.com', 'https://dash.cloudflare.com', 'DNS and WAF.'],
    [2, 'Vercel', 'devops@company.com', 'https://vercel.com', ''],
    [3, 'Zoho Mail', 'it@company.com', 'https://mail.zoho.com', 'Mail admin console.'],
  ];

  const sources = raw.map(([organizationId, source, username, url, notes], index) => ({
    id: index + 1,
    organizationId,
    source,
    username,
    // Demo values only — replace them as soon as the vault is in real use.
    password: encrypt(`Demo-${source.replace(/\s+/g, '')}-${1000 + index}!`, key),
    url,
    notes,
    createdAt: now,
    updatedAt: now,
    updatedBy: actor,
  }));

  return { organizations, sources };
}

main().catch((error) => {
  console.error('\nSeeding failed:', error);
  process.exit(1);
});
