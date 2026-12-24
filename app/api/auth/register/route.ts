/**
 * Open registration for this fork's accounts: email plus password, no
 * invitation. Answers with the session cookie, so a browser that registers is
 * signed in at once.
 */
import {
  accountsDisabledResponse,
  readCredential,
  readJsonBody,
  signedInResponse,
} from '@/lib/server/accounts/api';
import { hostAccountsEnabled } from '@/lib/server/accounts/enabled';
import {
  createAccount,
  EMAIL_TAKEN,
  findAccountByEmail,
  hashPassword,
} from '@/lib/server/accounts/store';
import { apiError } from '@/lib/server/api-response';
import { SlidingWindowFailureLimiter } from '@/lib/server/attempt-limiter';
import { clientIdentity, isTrustedProxyIdentity } from '@/lib/server/client-identity';

export const runtime = 'nodejs';

/**
 * Per-client throttle on registrations, applied only when the forwarding
 * headers are trusted (`lib/server/attempt-limiter.ts`): without a trusted
 * proxy every caller collapses into one bucket, and throttling that bucket
 * would let one attacker close registration for everybody.
 *
 * Every attempt counts, successful ones included — the point is not to protect
 * a credential but to bound how fast accounts can be created at all: each one
 * costs a scrypt derivation on the thread pool and a row in the table, and the
 * 409 for an address that is taken is an email prober. There is no
 * `recordSuccess` for that reason.
 */
const registerLimiter = new SlidingWindowFailureLimiter({ maxFailures: 8, windowMs: 10 * 60_000 });

export async function POST(request: Request) {
  if (!hostAccountsEnabled()) return accountsDisabledResponse();

  if (isTrustedProxyIdentity()) {
    const limit = registerLimiter.consume(clientIdentity(request));
    if (limit.limited) {
      const response = apiError('RATE_LIMITED', 429, 'Too many registration attempts');
      response.headers.set('Retry-After', String(limit.retryAfterSeconds));
      return response;
    }
  }

  const parsed = await readJsonBody(request);
  if ('response' in parsed) return parsed.response;
  const credential = readCredential(parsed.body);
  if ('error' in credential) return apiError('INVALID_REQUEST', 400, credential.error);

  // Checked before hashing so a repeated address does not pay for a scrypt
  // derivation; the unique index is what actually decides (two registrations
  // of one address can race past this).
  if (await findAccountByEmail(credential.email)) {
    return apiError('EMAIL_TAKEN', 409, 'That email already has an account');
  }

  const passwordHash = await hashPassword(credential.password);
  try {
    const account = await createAccount(credential.email, passwordHash);
    return signedInResponse(account);
  } catch (error) {
    if (error instanceof Error && error.message === EMAIL_TAKEN) {
      return apiError('EMAIL_TAKEN', 409, 'That email already has an account');
    }
    throw error;
  }
}
