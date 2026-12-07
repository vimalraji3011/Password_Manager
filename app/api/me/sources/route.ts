import { ok, withAuth } from '@/lib/api';
import { listSources } from '@/lib/repository';
import type { SafeSource } from '@/types';

/** GET /api/me/sources — the sources the signed-in user may view. */
export const GET = withAuth<SafeSource[]>(async ({ user }) => ok(await listSources(user)));
