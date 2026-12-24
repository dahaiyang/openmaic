/**
 * The account session cookie: a signed statement of who is signed in.
 *
 * `maic_account=<payload>.<signature>`, both base64url, where the payload is
 * `{ u: accountId, e: email, v: sessionVersion, x: expiryUnixSeconds }` and the
 * signature is an HMAC-SHA256 over the payload under a key derived from
 * `OPENMAIC_SECRET_KEY`.
 *
 * The signature alone only proves the cookie was issued here. `v` is what makes
 * a session revocable: it names the generation of the account's sessions, and
 * `maic_account.session_version` decides whether that generation is still
 * current (see `./verify-live.ts`). Verifying the HMAC stays free of I/O, so
 * callers that cannot reach the database — and the checks that run before one —
 * can still reject a forged cookie.
 *
 * Node-only and dependency-light on purpose. `proxy.ts` imports this to gate
 * requests, so it must not reach for `next/headers` or anything else that only
 * exists inside a route handler; `node:crypto` is all it needs.
 */
import { createHash, createHmac, timingSafeEqual } from 'node:crypto';

import { createLogger } from '@/lib/logger';
import { cookiesAreSecure } from '@/lib/server/cookie-secure';

const log = createLogger('Accounts');

export const ACCOUNT_SESSION_COOKIE = 'maic_account';

/** How long a signed session stays valid: 30 days, matched by the cookie's Max-Age. */
export const ACCOUNT_SESSION_MAX_AGE_SECONDS = 30 * 24 * 60 * 60;

/** What a verified session says. */
export interface AccountSession {
  readonly uid: string;
  readonly email: string;
  /** The account's session generation this cookie was issued under. */
  readonly version: number;
  /** Expiry, Unix seconds. */
  readonly exp: number;
}

interface AccountSessionPayload {
  u: string;
  e: string;
  v: number;
  x: number;
}

let warnedMissingSecret = false;

/**
 * The HMAC key, derived from `OPENMAIC_SECRET_KEY` so the session cookie never
 * uses the instance secret itself; `undefined` when it is unset.
 *
 * An unset secret refuses to sign and refuses to verify rather than throwing:
 * every page and API request passes through the proxy, so a throw here would
 * answer the whole deployment with a 500. Refusing means nobody is signed in
 * and `/login` says the credential was rejected, which an operator can act on
 * — and the warning names the variable to set.
 */
function sessionKey(): Buffer | undefined {
  const secret = process.env.OPENMAIC_SECRET_KEY?.trim();
  if (!secret) {
    if (!warnedMissingSecret) {
      warnedMissingSecret = true;
      log.error(
        'OPENMAIC_SECRET_KEY is not set, so account sessions cannot be signed or verified: ' +
          'nobody can sign in while HOST_ACCOUNTS_ENABLED is on. Set it to a long random ' +
          'string (the same on every instance) and restart.',
      );
    }
    return undefined;
  }
  return createHash('sha256').update(`openmaic-account-session:${secret}`).digest();
}

function base64urlEncode(value: Buffer): string {
  return value.toString('base64url');
}

function sign(payload: string, key: Buffer): string {
  return base64urlEncode(createHmac('sha256', key).update(payload).digest());
}

/**
 * Sign a session for an account. `null` when no instance secret is configured
 * (see {@link sessionKey}); the caller answers with a server error rather than
 * handing out an unsigned cookie.
 */
export function signAccountSession({
  uid,
  email,
  version,
}: {
  uid: string;
  email: string;
  version: number;
}): string | null {
  const key = sessionKey();
  if (!key) return null;
  const payload: AccountSessionPayload = {
    u: uid,
    e: email,
    v: version,
    x: Math.floor(Date.now() / 1000) + ACCOUNT_SESSION_MAX_AGE_SECONDS,
  };
  const encoded = base64urlEncode(Buffer.from(JSON.stringify(payload), 'utf8'));
  return `${encoded}.${sign(encoded, key)}`;
}

/**
 * The session a token proves, or `null` for anything unusable: a malformed
 * token, a bad signature, an expired one, or no instance secret to check it
 * with. Callers treat `null` as "not signed in"; a token that is present and
 * `null` is a rejected credential, never a fresh identity.
 */
export function verifyAccountSession(token: string | undefined | null): AccountSession | null {
  if (!token) return null;
  const separator = token.indexOf('.');
  if (separator <= 0 || separator === token.length - 1) return null;
  const encoded = token.slice(0, separator);
  const signature = token.slice(separator + 1);

  const key = sessionKey();
  if (!key) return null;

  const expected = sign(encoded, key);
  const given = Buffer.from(signature, 'utf8');
  const want = Buffer.from(expected, 'utf8');
  if (given.length !== want.length || !timingSafeEqual(given, want)) return null;

  let payload: AccountSessionPayload;
  try {
    payload = JSON.parse(Buffer.from(encoded, 'base64url').toString('utf8'));
  } catch {
    return null;
  }
  if (
    !payload ||
    typeof payload.u !== 'string' ||
    payload.u === '' ||
    typeof payload.e !== 'string' ||
    typeof payload.x !== 'number' ||
    !Number.isFinite(payload.x) ||
    // A cookie without a usable version cannot be checked against the account's
    // current generation, so it is refused rather than trusted: that is what
    // retires the cookies issued before sessions became revocable.
    typeof payload.v !== 'number' ||
    !Number.isInteger(payload.v) ||
    payload.v < 0
  ) {
    return null;
  }
  if (payload.x <= Math.floor(Date.now() / 1000)) return null;
  return { uid: payload.u, email: payload.e, version: payload.v, exp: payload.x };
}

/**
 * The complete `Set-Cookie` value for a signed session. `Secure` follows the
 * app's other cookies (`cookiesAreSecure()`): without the `COOKIE_SECURE=0`
 * opt-out a plain-HTTP browser would drop it and the sign-in would never take.
 */
export function accountSessionCookie(token: string): string {
  const parts = [
    `${ACCOUNT_SESSION_COOKIE}=${token}`,
    'HttpOnly',
    'Path=/',
    'SameSite=Lax',
    `Max-Age=${ACCOUNT_SESSION_MAX_AGE_SECONDS}`,
  ];
  if (cookiesAreSecure()) parts.push('Secure');
  return parts.join('; ');
}

/** The `Set-Cookie` value that drops the session cookie (sign-out). */
export function clearedAccountSessionCookie(): string {
  const parts = [`${ACCOUNT_SESSION_COOKIE}=`, 'HttpOnly', 'Path=/', 'SameSite=Lax', 'Max-Age=0'];
  if (cookiesAreSecure()) parts.push('Secure');
  return parts.join('; ');
}

/**
 * The session cookie's value out of a raw `Cookie` header. The proxy reads
 * cookies through `NextRequest`, but an {@link OwnerAuthMethod} is handed only
 * the headers, so it parses them here.
 */
export function readSessionCookie(cookieHeader: string | null | undefined): string | undefined {
  if (!cookieHeader) return undefined;
  for (const pair of cookieHeader.split(';')) {
    const separator = pair.indexOf('=');
    if (separator === -1) continue;
    if (pair.slice(0, separator).trim() !== ACCOUNT_SESSION_COOKIE) continue;
    const value = pair.slice(separator + 1).trim();
    return value === '' ? undefined : value;
  }
  return undefined;
}

/** The owner id a signed-in account resolves to (see `./owner-auth.ts`). */
export function accountOwnerId(uid: string): string {
  return `user:${uid}`;
}

/** Reset the once-per-process secret warning. Exists for tests. */
export function resetAccountSessionWarningForTests(): void {
  warnedMissingSecret = false;
}
