import { missingIds, setSourceUsers, usersBySource } from '@/lib/access';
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
import { sources } from '@/lib/repository';
import { fieldErrors, sourceUsersSchema } from '@/lib/validation';
import type { AssignedUser } from '@/types';

type Params = { id: string };

/** GET /api/sources/[id]/users — admin only; who has access to this source. */
export const GET = withAuthParams<AssignedUser[], Params>(
  async ({ params }) => {
    const source = await sources.byId(parseId(params.id) ?? 0);
    if (!source) return notFound('Source');
    return ok((await usersBySource([source.id])).get(source.id) ?? []);
  },
  { role: 'admin' },
);

/** PUT /api/sources/[id]/users — admin only; assign and revoke by replacing the list. */
export const PUT = withAuthParams<AssignedUser[], Params>(
  async ({ params, request, user: admin }) => {
    const source = await sources.byId(parseId(params.id) ?? 0);
    if (!source) return notFound('Source');

    const parsed = sourceUsersSchema.safeParse(await readBody(request));
    if (!parsed.success) return fail('Invalid user list.', 422, fieldErrors(parsed.error));
    const { userIds } = parsed.data;
    if ((await missingIds('users', userIds)).length > 0) {
      return fail('One of the selected users no longer exists.', 422);
    }

    await setSourceUsers(source.id, userIds, admin.name);
    await recordAudit({
      action: 'ACCESS_UPDATED',
      actor: { id: admin.id, name: admin.name, email: admin.email },
      ip: clientIp(request),
      userAgent: userAgent(request),
      organizationId: source.organizationId,
      sourceId: source.id,
      source: source.source,
      detail: `Users with access: ${userIds.length}`,
    });

    return ok((await usersBySource([source.id])).get(source.id) ?? []);
  },
  { role: 'admin' },
);
