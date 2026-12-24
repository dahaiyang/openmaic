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
import { boundIdentityKey, SlidingWindowFailureLimiter } from '@/lib/server/attempt-limiter';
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

/**
 * Per-account throttle, and the one that always applies.
 *
 * The limiter above needs a trustworthy client address, which an operator has
 * to opt into and a brute-force attacker can rotate past when they do not. A
 * sign-in carries a second bucket key that needs neither: the address it claims
 * to be. It is normalised server-side, and a password guesser cannot vary it —
 * varying it is giving up on the account. So this budget is spent by every
 * attempt against one address, from anywhere, whether or not a proxy is
 * trusted.
 *
 * The cost is that somebody who knows an address can lock its owner out of
 * signing in for up to a window. 15 attempts per 15 minutes leaves room for a
 * person who mistypes while being far too slow to search a password space, and
 * the window is short enough that the lockout is an annoyance rather than a
 * takeover. Unlike the shared `direct` bucket this cannot be used to lock out
 * *everybody*: one address is one budget.
 */
const emailLimiter = new SlidingWindowFailureLimiter({ maxFailures: 15, windowMs: 15 * 60_000 });

/** The limiter key for an address. Bounded like any other identity key. */
function emailKey(email: string): string {
  return boundIdentityKey(`email:${email}`);
}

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

  // Before the account is looked up, so an address without an account is
  // throttled on exactly the same terms as one with it: skipping the count for
  // "no such account" would turn the 429 into an email prober, which is the
  // channel the identical 401s above exist to close.
  const emailLimit = emailLimiter.consume(emailKey(credential.email));
  if (emailLimit.limited) {
    const response = apiError('RATE_LIMITED', 429, 'Too many sign-in attempts');
    response.headers.set('Retry-After', String(emailLimit.retryAfterSeconds));
    return response;
  }

  const account = await findAccountByEmail(credential.email);
  if (!account || !(await verifyPassword(credential.password, account.password_hash))) {
    return apiError('INVALID_CREDENTIAL', 401, 'Incorrect email or password');
  }

  if (trusted) loginLimiter.recordSuccess(identity);
  emailLimiter.recordSuccess(emailKey(credential.email));
  return signedInResponse(account);
}
