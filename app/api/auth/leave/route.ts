import { ok, withPublic } from '@/lib/api';
import { markSessionLeaving } from '@/lib/auth';

/**
 * POST /api/auth/leave
 *
 * Sent as a page closes. Deliberately not wrapped in `withAuth`, which would
 * count it as activity and cancel the very deadline it sets.
 */
export const POST = withPublic(async () => {
  await markSessionLeaving();
  return ok({ leaving: true });
});
