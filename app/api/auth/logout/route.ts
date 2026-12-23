/** Sign out: drop the session cookie. Nothing is stored server-side to revoke. */
import { accountsDisabledResponse } from '@/lib/server/accounts/api';
import { hostAccountsEnabled } from '@/lib/server/accounts/enabled';
import { clearedAccountSessionCookie } from '@/lib/server/accounts/session';
import { apiSuccess } from '@/lib/server/api-response';

export const runtime = 'nodejs';

export async function POST() {
  if (!hostAccountsEnabled()) return accountsDisabledResponse();
  const response = apiSuccess({ signedIn: false });
  response.headers.append('set-cookie', clearedAccountSessionCookie());
  return response;
}
