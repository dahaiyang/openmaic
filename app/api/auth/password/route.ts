/**
 * Change the signed-in account's password, and with it retire every session
 * issued under the old one.
 *
 * This is the other half of revocable sessions (`lib/server/accounts/session.ts`):
 * somebody whose cookie or password leaked needs a way to end the access it
 * gave, and changing the password here moves the account's `session_version` on,
 * so every cookie handed out before this request stops working. The caller's own
 * cookie is reissued at the new version, so the browser that changed the
 * password stays signed in and every other one does not.
 */
import { cookies } from 'next/headers';

import {
  accountsDisabledResponse,
  PASSWORD_MAX_LENGTH,
  PASSWORD_MIN_LENGTH,
  readJsonBody,
} from '@/lib/server/accounts/api';
import { hostAccountsEnabled } from '@/lib/server/accounts/enabled';
import {
  ACCOUNT_SESSION_COOKIE,
  accountSessionCookie,
  signAccountSession,
} from '@/lib/server/accounts/session';
import {
  findAccountById,
  hashPassword,
  updatePasswordAndBumpSessionVersion,
  verifyPassword,
} from '@/lib/server/accounts/store';
import { verifyLiveAccountSession } from '@/lib/server/accounts/verify-live';
import { apiError, apiSuccess } from '@/lib/server/api-response';
import { boundIdentityKey, SlidingWindowFailureLimiter } from '@/lib/server/attempt-limiter';

export const runtime = 'nodejs';

/**
 * Per-account throttle on a wrong current password. A session cookie already
 * stands in front of this route, so the budget is spent by somebody who holds
 * the cookie and is guessing the password behind it — exactly the attempt this
 * is here to bound. Keyed by account id, which the cookie proves, so it cannot
 * be rotated and cannot lock out anybody else.
 */
const currentPasswordLimiter = new SlidingWindowFailureLimiter({
  maxFailures: 10,
  windowMs: 5 * 60_000,
});

/** One answer for every rejected credential, as the sign-in route does. */
function rejected() {
  return apiError('INVALID_CREDENTIAL', 401, 'Incorrect email or password');
}

export async function POST(request: Request) {
  if (!hostAccountsEnabled()) return accountsDisabledResponse();

  const store = await cookies();
  const session = await verifyLiveAccountSession(store.get(ACCOUNT_SESSION_COOKIE)?.value);
  if (!session) return rejected();

  const parsed = await readJsonBody(request);
  if ('response' in parsed) return parsed.response;
  const body = parsed.body as { currentPassword?: unknown; newPassword?: unknown } | null;
  if (typeof body !== 'object' || body === null) {
    return apiError('INVALID_REQUEST', 400, 'Expected { currentPassword, newPassword }');
  }
  const { currentPassword, newPassword } = body;
  if (typeof currentPassword !== 'string' || typeof newPassword !== 'string') {
    return apiError('INVALID_REQUEST', 400, 'Expected { currentPassword, newPassword }');
  }
  if (newPassword.length < PASSWORD_MIN_LENGTH || newPassword.length > PASSWORD_MAX_LENGTH) {
    return apiError(
      'INVALID_REQUEST',
      400,
      `Password must be ${PASSWORD_MIN_LENGTH}-${PASSWORD_MAX_LENGTH} characters`,
    );
  }

  const limit = currentPasswordLimiter.consume(boundIdentityKey(`uid:${session.uid}`));
  if (limit.limited) {
    const response = apiError('RATE_LIMITED', 429, 'Too many attempts');
    response.headers.set('Retry-After', String(limit.retryAfterSeconds));
    return response;
  }

  const account = await findAccountById(session.uid);
  if (!account || !(await verifyPassword(currentPassword, account.password_hash))) {
    return rejected();
  }
  currentPasswordLimiter.recordSuccess(boundIdentityKey(`uid:${session.uid}`));

  const passwordHash = await hashPassword(newPassword);
  const version = await updatePasswordAndBumpSessionVersion(account.id, passwordHash);
  if (version === undefined) return rejected();

  // Signed at the new version: every cookie from before this request, this
  // caller's included, is now a session the account has moved past.
  const token = signAccountSession({ uid: account.id, email: account.email, version });
  if (!token) {
    return apiError(
      'INTERNAL_ERROR',
      500,
      'Account sessions are not configured on this server (OPENMAIC_SECRET_KEY is not set)',
    );
  }
  const response = apiSuccess({ signedIn: true });
  response.headers.append('set-cookie', accountSessionCookie(token));
  return response;
}
