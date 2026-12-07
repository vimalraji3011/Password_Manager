import { missingIds, setUserSources } from '@/lib/access';
import { clientIp, fail, ok, readBody, userAgent, withAuth } from '@/lib/api';
import { recordAudit } from '@/lib/audit';
import { findUserByEmail, hashPassword, users } from '@/lib/auth';
import { PASSWORD_KDF } from '@/lib/password-kdf';
import { listUsersWithAccess, userWithAccess } from '@/lib/user-admin';
import { createUserSchema, fieldErrors } from '@/lib/validation';
import type { UserWithAccess } from '@/types';

/** GET /api/users — admin only; every account with its sources and access count. */
export const GET = withAuth<UserWithAccess[]>(async () => ok(await listUsersWithAccess()), {
  role: 'admin',
});

/**
 * POST /api/users — admin only.
 *
 * `password` is the browser-derived proof of a temporary password; it is bcrypted
 * here and the user is prompted to change it after signing in.
 */
export const POST = withAuth<UserWithAccess>(
  async ({ request, user: admin }) => {
    const parsed = createUserSchema.safeParse(await readBody(request));
    if (!parsed.success) {
      return fail('Please correct the highlighted fields.', 422, fieldErrors(parsed.error));
    }
    const { name, email, mobile, role, password, sourceIds } = parsed.data;

    if (await findUserByEmail(email)) {
      return fail('An account with that email already exists.', 409, {
        email: 'This email is already in use.',
      });
    }
    if ((await missingIds('sources', sourceIds)).length > 0) {
      return fail('One of the selected sources no longer exists.', 422, {
        sourceIds: 'Reload and select again.',
      });
    }

    const now = new Date().toISOString();
    const created = await users.insert({
      name,
      email,
      mobile,
      role,
      passwordHash: await hashPassword(password),
      passwordKdf: PASSWORD_KDF,
      isActive: true,
      mustChangePassword: true,
      lastLogin: null,
      createdAt: now,
      updatedAt: now,
      updatedBy: admin.name,
    });
    if (role !== 'admin') await setUserSources(created.id, sourceIds, admin.name);

    await recordAudit({
      action: 'USER_CREATED',
      actor: { id: admin.id, name: admin.name, email: admin.email },
      ip: clientIp(request),
      userAgent: userAgent(request),
      detail: `${email} (${role}); sources assigned: ${role === 'admin' ? 'all' : sourceIds.length}`,
    });

    return ok(await userWithAccess(created), { status: 201 });
  },
  { role: 'admin' },
);
