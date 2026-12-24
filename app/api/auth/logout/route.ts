/**
 * Sign out: drop the session cookie, and retire every session this account has
 * already been issued.
 *
 * Dropping the cookie only affects the browser that asks. Moving the account's
 * `session_version` on is what makes signing out mean something for a cookie
 * that leaked (a shared machine, a proxy log, a backup): every one of them is
 * refused from here on, and the next sign-in issues a cookie of the new
 * generation.
 */
import { accountsDisabledResponse } from '@/lib/server/accounts/api';
import { hostAccountsEnabled } from '@/lib/server/accounts/enabled';
import {
  clearedAccountSessionCookie,
  readSessionCookie,
  verifyAccountSession,
} from '@/lib/server/accounts/session';
import { bumpSessionVersion } from '@/lib/server/accounts/store';
import { apiSuccess } from '@/lib/server/api-response';
import { createLogger } from '@/lib/logger';

const log = createLogger('Accounts');

export const runtime = 'nodejs';

export async function POST(request: Request) {
  if (!hostAccountsEnabled()) return accountsDisabledResponse();

  // The signature is enough to name the account to revoke: a forged cookie
  // names nobody. The revocation is best-effort — a browser that asks to sign
  // out always has its cookie cleared, even if the database is unreachable.
  const session = verifyAccountSession(readSessionCookie(request.headers.get('cookie')));
  if (session) {
    try {
      await bumpSessionVersion(session.uid);
    } catch (error) {
      log.error('Sign-out could not revoke the account’s other sessions:', error);
    }
  }

  const response = apiSuccess({ signedIn: false });
  response.headers.append('set-cookie', clearedAccountSessionCookie());
  return response;
}
