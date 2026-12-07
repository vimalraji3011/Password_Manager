import { missingIds, setUserSources, sourcesByUser } from '@/lib/access';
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
import { users } from '@/lib/auth';
import { fieldErrors, userSourcesSchema } from '@/lib/validation';
import type { AssignedSource } from '@/types';

type Params = { id: string };

/** GET /api/users/[id]/sources — admin only; the user's assigned sources. */
export const GET = withAuthParams<AssignedSource[], Params>(
  async ({ params }) => {
    const target = await users.byId(parseId(params.id) ?? 0);
    if (!target) return notFound('User');
    return ok((await sourcesByUser(target.id)).get(target.id) ?? []);
  },
  { role: 'admin' },
);

/** PUT /api/users/[id]/sources — admin only; replaces the user's assignments. */
export const PUT = withAuthParams<AssignedSource[], Params>(
  async ({ params, request, user: admin }) => {
    const target = await users.byId(parseId(params.id) ?? 0);
    if (!target) return notFound('User');
    if (target.role === 'admin') {
      return fail('Administrators already have access to every source.', 409);
    }

    const parsed = userSourcesSchema.safeParse(await readBody(request));
    if (!parsed.success) return fail('Invalid source list.', 422, fieldErrors(parsed.error));
    const { sourceIds } = parsed.data;
    if ((await missingIds('sources', sourceIds)).length > 0) {
      return fail('One of the selected sources no longer exists.', 422);
    }

    await setUserSources(target.id, sourceIds, admin.name);
    await recordAudit({
      action: 'ACCESS_UPDATED',
      actor: { id: admin.id, name: admin.name, email: admin.email },
      ip: clientIp(request),
      userAgent: userAgent(request),
      detail: `${target.email}; sources assigned: ${sourceIds.length}`,
    });

    return ok((await sourcesByUser(target.id)).get(target.id) ?? []);
  },
  { role: 'admin' },
);
