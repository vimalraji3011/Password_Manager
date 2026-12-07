import { missingIds, setUserSources } from '@/lib/access';
import {
  clientIp,
  fail,
  notFound,
  ok,
  parseId,
  readBody,
  userAgent,
  withAuthParams,
} from '@/lib/api';
import { recordAudit } from '@/lib/audit';
import { revokeUserSessions, users } from '@/lib/auth';
import { userWithAccess } from '@/lib/user-admin';
import { fieldErrors, updateUserSchema } from '@/lib/validation';
import type { UserWithAccess } from '@/types';

type Params = { id: string };

/** GET /api/users/[id] — admin only. */
export const GET = withAuthParams<UserWithAccess, Params>(
  async ({ params }) => {
    const target = await users.byId(parseId(params.id) ?? 0);
    if (!target) return notFound('User');
    return ok(await userWithAccess(target));
  },
  { role: 'admin' },
);

/**
 * PATCH /api/users/[id] — admin only: edit, activate/deactivate, reassign sources.
 *
 * There is no DELETE: accounts are deactivated so their audit history keeps a
 * real owner.
 */
export const PATCH = withAuthParams<UserWithAccess, Params>(
  async ({ params, request, user: admin }) => {
    const target = await users.byId(parseId(params.id) ?? 0);
    if (!target) return notFound('User');

    const parsed = updateUserSchema.safeParse(await readBody(request));
    if (!parsed.success) {
      return fail('Please correct the highlighted fields.', 422, fieldErrors(parsed.error));
    }
    const { sourceIds, ...changes } = parsed.data;

    // Otherwise the last administrator could lock everyone out.
    if (
      target.id === admin.id &&
      (changes.isActive === false || (changes.role && changes.role !== 'admin'))
    ) {
      return fail('You cannot deactivate or demote your own account.', 409);
    }
    if (sourceIds && (await missingIds('sources', sourceIds)).length > 0) {
      return fail('One of the selected sources no longer exists.', 422, {
        sourceIds: 'Reload and select again.',
      });
    }

    const updated = await users.update(target.id, {
      ...changes,
      updatedAt: new Date().toISOString(),
      updatedBy: admin.name,
    });
    if (!updated) return notFound('User');

    if (sourceIds && updated.role !== 'admin') {
      await setUserSources(target.id, sourceIds, admin.name);
    }

    const activation =
      changes.isActive !== undefined && changes.isActive !== target.isActive
        ? changes.isActive
        : null;

    // Both take effect immediately rather than at the next sign-in.
    if (activation === false || updated.role !== target.role) await revokeUserSessions(target.id);

    await recordAudit({
      action:
        activation === null ? 'USER_UPDATED' : activation ? 'USER_ACTIVATED' : 'USER_DEACTIVATED',
      actor: { id: admin.id, name: admin.name, email: admin.email },
      ip: clientIp(request),
      userAgent: userAgent(request),
      detail: `${updated.email}${sourceIds ? `; sources assigned: ${sourceIds.length}` : ''}`,
    });

    return ok(await userWithAccess(updated));
  },
  { role: 'admin' },
);
