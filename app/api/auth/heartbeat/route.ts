import { ok, noStore, unauthorized, withPublic } from '@/lib/api';
import { getCurrentUser } from '@/lib/auth';

/**
 * POST /api/auth/heartbeat
 *
 * "A page is still open": cancels a pending close deadline. Unlike `withAuth`
 * it does not slide the idle timeout, because no person did anything.
 */
export const POST = withPublic(async () => {
  if (!(await getCurrentUser())) return unauthorized();
  return noStore(ok({ alive: true }));
});
