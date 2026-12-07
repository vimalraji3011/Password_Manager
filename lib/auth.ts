import 'server-only';
import { randomUUID } from 'node:crypto';
import bcrypt from 'bcryptjs';
import { cookies } from 'next/headers';
import { redirect } from 'next/navigation';
import { query } from '@/lib/db';
import {
  SESSION_COOKIE,
  getExpirySeconds,
  refreshSessionToken,
  sessionCookieOptions,
  signSessionToken,
  verifySessionToken,
} from '@/lib/session';
import { Table } from '@/lib/table';
import type { Role, SafeUser, SessionPayload, User } from '@/types';

/**
 * Server-side authentication helpers.
 *
 * Split from `lib/session.ts` on purpose: token verification must run in the
 * Edge runtime (middleware), while bcrypt and the database are Node-only.
 *
 * A request is authenticated only when the cookie's JWT is valid *and* the
 * matching row in `user_sessions` is live *and* the account is active.
 */

const BCRYPT_ROUNDS = 12;

/** How long a closed page's session survives, so that a refresh does not sign you out. */
const LEAVE_GRACE_SECONDS = Number(process.env.SESSION_LEAVE_GRACE_SECONDS) || 20;

export const users = new Table<User>('users', [
  'name',
  'email',
  'mobile',
  'passwordHash',
  'passwordKdf',
  'role',
  'isActive',
  'mustChangePassword',
  'lastLogin',
  'createdAt',
  'updatedAt',
  'updatedBy',
]);

export function hashPassword(plain: string): Promise<string> {
  return bcrypt.hash(plain, BCRYPT_ROUNDS);
}

export function comparePassword(plain: string, hash: string): Promise<boolean> {
  return bcrypt.compare(plain, hash);
}

export function toSafeUser(user: User): SafeUser {
  const { passwordHash: _passwordHash, ...safe } = user;
  return safe;
}

export async function findUserByEmail(email: string): Promise<User | undefined> {
  return (await users.where('WHERE lower(email) = lower($1)', [email.trim()]))[0];
}

/** Read + verify the session cookie. Does not consult the database. */
export async function getSession(): Promise<SessionPayload | null> {
  const jar = await cookies();
  const token = jar.get(SESSION_COOKIE)?.value;
  if (!token) return null;
  return verifySessionToken(token);
}

/**
 * Resolve the session all the way to the stored user record.
 *
 * The single UPDATE both validates the server-side session and cancels a pending
 * "page closed" deadline — but only if that deadline has not already passed.
 */
export async function getCurrentUser(): Promise<User | null> {
  const session = await getSession();
  if (!session) return null;

  const live = await query(
    `UPDATE user_sessions SET last_seen = now(), leave_at = NULL
      WHERE id = $1 AND user_id = $2 AND revoked_at IS NULL AND expires_at > now()
        AND (leave_at IS NULL OR leave_at > now())
      RETURNING id`,
    [session.sid, session.sub],
  );
  if (live.length === 0) return null;

  const user = await users.byId(session.sub);
  return user?.isActive ? user : null;
}

/** For server pages: the signed-in user, or leave through the route that clears the cookie. */
export async function requireUser(): Promise<User> {
  const user = await getCurrentUser();
  if (!user) redirect('/api/auth/session-expired');
  return user;
}

export async function requireAdmin(): Promise<User> {
  const user = await requireUser();
  if (user.role !== 'admin') redirect('/dashboard?denied=1');
  return user;
}

/** Create a server-side session and issue its cookie after a successful credential check. */
export async function createSession(user: User): Promise<void> {
  const sid = randomUUID();
  // The absolute deadline is set once, here, and survives every refresh.
  const abs = Math.floor(Date.now() / 1000) + getExpirySeconds();

  await query('DELETE FROM user_sessions WHERE expires_at < now()');
  await query(
    'INSERT INTO user_sessions (id, user_id, expires_at) VALUES ($1, $2, to_timestamp($3))',
    [sid, user.id, abs],
  );

  const token = await signSessionToken({
    sub: user.id,
    sid,
    email: user.email,
    name: user.name,
    role: user.role,
    abs,
  });

  const jar = await cookies();
  jar.set(SESSION_COOKIE, token, sessionCookieOptions());
}

/**
 * Slide the idle window forward for an active user. A no-op when the token is
 * fresh, pinned to the absolute deadline, or invalid.
 */
export async function refreshSession(): Promise<void> {
  const jar = await cookies();
  const token = jar.get(SESSION_COOKIE)?.value;
  if (!token) return;

  const renewed = await refreshSessionToken(token);
  if (!renewed) return;

  jar.set(SESSION_COOKIE, renewed, sessionCookieOptions());
}

/** Start the countdown for a closed page. Any later request from the session cancels it. */
export async function markSessionLeaving(): Promise<void> {
  const session = await getSession();
  if (!session) return;
  await query(
    `UPDATE user_sessions SET leave_at = now() + make_interval(secs => $2)
      WHERE id = $1 AND revoked_at IS NULL AND (leave_at IS NULL OR leave_at > now())`,
    [session.sid, LEAVE_GRACE_SECONDS],
  );
}

/** Revoke every session of a user, optionally sparing one. */
export async function revokeUserSessions(userId: number, exceptSid?: string): Promise<void> {
  await query(
    `UPDATE user_sessions SET revoked_at = now()
      WHERE user_id = $1 AND revoked_at IS NULL AND ($2::uuid IS NULL OR id <> $2::uuid)`,
    [userId, exceptSid ?? null],
  );
}

export async function destroySession(): Promise<void> {
  const session = await getSession();
  if (session) {
    await query('UPDATE user_sessions SET revoked_at = now() WHERE id = $1', [session.sid]);
  }
  const jar = await cookies();
  // Overwrite before deleting: some proxies drop a bare `Max-Age=0` delete.
  jar.set(SESSION_COOKIE, '', sessionCookieOptions(0));
  jar.delete(SESSION_COOKIE);
}

/** Capability matrix. Kept in one place so UI and API can't drift apart. */
export const PERMISSIONS = {
  admin: [
    'organization:create',
    'organization:update',
    'organization:delete',
    'source:create',
    'source:update',
    'source:delete',
    'source:reveal',
    'user:reset-password',
    'user:manage',
    'reset:approve',
    'audit:view',
  ],
  // Non-admins only ever act on the sources assigned to them.
  viewer: ['organization:read', 'source:read', 'source:reveal'],
} as const;

export type Permission = (typeof PERMISSIONS)['admin'][number] | (typeof PERMISSIONS)['viewer'][number];

export function can(role: Role, permission: Permission): boolean {
  if (role === 'admin') return true; // admin has full access by definition
  return (PERMISSIONS.viewer as readonly string[]).includes(permission);
}
