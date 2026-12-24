/**
 * Who the browser's session cookie says it is. The sign-in page asks before
 * showing its form, and the workspace shell asks to fill its account block
 * (`components/accounts/account-shell-extensions.tsx`).
 */
import { cookies } from 'next/headers';

import { accountsDisabledResponse } from '@/lib/server/accounts/api';
import { hostAccountsEnabled } from '@/lib/server/accounts/enabled';
import { ACCOUNT_SESSION_COOKIE, accountOwnerId } from '@/lib/server/accounts/session';
import { verifyLiveAccountSession } from '@/lib/server/accounts/verify-live';
import { apiSuccess } from '@/lib/server/api-response';

export const runtime = 'nodejs';

export async function GET() {
  if (!hostAccountsEnabled()) return accountsDisabledResponse();
  const store = await cookies();
  // Checked against the account's current session generation, like every other
  // surface: a cookie the account has revoked must not answer "signed in" here
  // while every request it makes is refused.
  const session = await verifyLiveAccountSession(store.get(ACCOUNT_SESSION_COOKIE)?.value);
  if (!session) return apiSuccess({ signedIn: false });
  return apiSuccess({
    signedIn: true,
    email: session.email,
    ownerId: accountOwnerId(session.uid),
  });
}
