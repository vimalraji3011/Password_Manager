import 'server-only';
import { sourcesByUser } from '@/lib/access';
import { toSafeUser, users } from '@/lib/auth';
import type { AssignedSource, User, UserWithAccess } from '@/types';

/** A user with their explicit grants. Admins have everything by role, so none are listed. */
function combine(user: User, grants: Map<number, AssignedSource[]>): UserWithAccess {
  const sources = user.role === 'admin' ? [] : (grants.get(user.id) ?? []);
  return { ...toSafeUser(user), sources, accessCount: sources.length };
}

export async function userWithAccess(user: User): Promise<UserWithAccess> {
  return combine(user, await sourcesByUser(user.id));
}

export async function listUsersWithAccess(): Promise<UserWithAccess[]> {
  const [all, grants] = await Promise.all([users.all(), sourcesByUser()]);
  return all
    .map((user) => combine(user, grants))
    .sort((a, b) => a.role.localeCompare(b.role) || a.name.localeCompare(b.name));
}
