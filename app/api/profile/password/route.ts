import { clientIp, fail, ok, readBody, userAgent, withAuth } from '@/lib/api';
import { recordAudit } from '@/lib/audit';
import { PASSWORD_KDF } from '@/lib/password-kdf';
import { comparePassword, getSession, hashPassword, revokeUserSessions, users } from '@/lib/auth';
import { changePasswordSchema, fieldErrors } from '@/lib/validation';

/**
 * POST /api/profile/password
 *
 * Change your own password. Requires the current one, so a hijacked session
 * cannot lock the real owner out of their account.
 *
 * This is also the password used to reveal credentials, so changing it here
 * immediately changes what must be typed in the reveal dialog.
 */
export const POST = withAuth<{ changed: true }>(async ({ request, user }) => {
  const parsed = changePasswordSchema.safeParse(await readBody(request));
  if (!parsed.success) {
    return fail('Please correct the highlighted fields.', 422, fieldErrors(parsed.error));
  }

  const { currentPassword, password } = parsed.data;

  const valid = await comparePassword(currentPassword, user.passwordHash);
  if (!valid) {
    return fail('Your current password is not correct.', 422, {
      currentPassword: 'This does not match your current password.',
    });
  }

  // Reusing the same password is not an error, but it is not a change either.
  if (await comparePassword(password, user.passwordHash)) {
    return fail('Choose a password you have not used here before.', 422, {
      password: 'This is already your current password.',
    });
  }

  await users.update(user.id, {
    // `password` is already the browser-derived proof; bcrypt goes on top.
    passwordHash: await hashPassword(password),
    passwordKdf: PASSWORD_KDF,
    mustChangePassword: false,
    updatedAt: new Date().toISOString(),
  });

  // Any other signed-in browser must authenticate again with the new password.
  await revokeUserSessions(user.id, (await getSession())?.sid);

  await recordAudit({
    action: 'RESET_COMPLETED',
    actor: { id: user.id, name: user.name, email: user.email },
    ip: clientIp(request),
    userAgent: userAgent(request),
    detail: 'Login password changed from profile',
  });

  return ok({ changed: true });
});
