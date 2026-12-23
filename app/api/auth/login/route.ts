/**
 * Sign in with an email and password. A wrong password and an unregistered
 * address answer identically, so the route never says which addresses have
 * accounts.
 */
import {
  accountsDisabledResponse,
  readCredential,
  readJsonBody,
  signedInResponse,
} from '@/lib/server/accounts/api';
import { hostAccountsEnabled } from '@/lib/server/accounts/enabled';
import { findAccountByEmail, verifyPassword } from '@/lib/server/accounts/store';
import { apiError } from '@/lib/server/api-response';
import { SlidingWindowFailureLimiter } from '@/lib/server/attempt-limiter';
import { clientIdentity, isTrustedProxyIdentity } from '@/lib/server/client-identity';

export const runtime = 'nodejs';

/**
 * Per-client throttle on failed sign-ins, on the same terms as the
 * access-code one (`lib/server/attempt-limiter.ts`): applied only when the
 * forwarding headers are trusted, because without a trusted proxy the app
 * cannot attribute a request to a client and a shared budget would only be a
 * denial-of-service lever.
 */
const loginLimiter = new SlidingWindowFailureLimiter({ maxFailures: 10, windowMs: 60_000 });

export async function POST(request: Request) {
  if (!hostAccountsEnabled()) return accountsDisabledResponse();

  const trusted = isTrustedProxyIdentity();
  const identity = clientIdentity(request);
  if (trusted) {
    const limit = loginLimiter.consume(identity);
    if (limit.limited) {
      const response = apiError('RATE_LIMITED', 429, 'Too many sign-in attempts');
      response.headers.set('Retry-After', String(limit.retryAfterSeconds));
      return response;
    }
  }

  const parsed = await readJsonBody(request);
  if ('response' in parsed) return parsed.response;
  const credential = readCredential(parsed.body);
  // A malformed credential cannot match any account; answered like a wrong
  // one so the route's 400s do not become an email prober.
  if ('error' in credential) {
    return apiError('INVALID_CREDENTIAL', 401, 'Incorrect email or password');
  }

  const account = await findAccountByEmail(credential.email);
  if (!account || !(await verifyPassword(credential.password, account.password_hash))) {
    return apiError('INVALID_CREDENTIAL', 401, 'Incorrect email or password');
  }

  if (trusted) loginLimiter.recordSuccess(identity);
  return signedInResponse(account);
}
