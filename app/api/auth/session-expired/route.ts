import { NextResponse, type NextRequest } from 'next/server';
import { getCurrentUser, getSession } from '@/lib/auth';
import { SESSION_COOKIE } from '@/lib/session';

/**
 * GET /api/auth/session-expired
 *
 * Where a page goes when its token still verifies but the server-side session
 * does not. Clearing the cookie here is what stops middleware from bouncing the
 * visitor between /login and /dashboard.
 */
export async function GET(request: NextRequest) {
  const next = request.nextUrl.searchParams.get('next');

  // A live session is never ended by visiting this URL.
  if (await getCurrentUser()) {
    return new NextResponse(null, { status: 307, headers: { location: '/dashboard' } });
  }

  const params = new URLSearchParams({ expired: '1' });
  if (next?.startsWith('/') && !/^\/[/\\]/.test(next)) params.set('next', next);

  // Relative Location, so a proxy's internal host name never leaks into it.
  const response = new NextResponse(null, {
    status: 307,
    headers: { location: `/login?${params}`, 'cache-control': 'no-store' },
  });
  // Only when a cookie arrived: a cross-site link (which sends none) cannot sign anyone out.
  if (await getSession()) response.cookies.delete(SESSION_COOKIE);
  return response;
}
