import { Suspense } from 'react';
import { AppShell } from '@/components/layout/app-shell';
import { IdleTimeout } from '@/components/layout/idle-timeout';
import { MustChangePasswordBanner } from '@/components/layout/must-change-password-banner';
import { RouteNotices } from '@/components/layout/route-notices';
import { SessionGuard } from '@/components/layout/session-guard';
import { requireUser, toSafeUser } from '@/lib/auth';
import { getIdleTimeoutSeconds } from '@/lib/session';

/**
 * Layout for every authenticated page.
 *
 * The `(app)` route group shares this chrome without adding a URL segment, so
 * the paths stay exactly as specified (/dashboard, /organizations, …).
 *
 * Middleware has already rejected anonymous requests; the check here is the
 * backstop that also catches revoked sessions and deactivated accounts.
 */
export default async function AuthenticatedLayout({ children }: { children: React.ReactNode }) {
  const user = await requireUser();

  return (
    <AppShell user={toSafeUser(user)}>
      {/* Reads query flags, so it needs its own boundary. Renders nothing. */}
      <Suspense fallback={null}>
        <RouteNotices />
      </Suspense>

      {/* Clears the screen on an unattended machine; the token expiry is the
          control this mirrors. */}
      <IdleTimeout idleSeconds={getIdleTimeoutSeconds()} />

      <SessionGuard />

      {user.mustChangePassword ? <MustChangePasswordBanner email={user.email} /> : null}

      {children}
    </AppShell>
  );
}
