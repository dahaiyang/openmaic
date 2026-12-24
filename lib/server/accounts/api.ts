/**
 * What `/api/auth/*` shares: the credential it accepts, the response that
 * signs somebody in, and the answer when account mode is off.
 */
import { NextResponse } from 'next/server';

import { apiError, apiSuccess } from '@/lib/server/api-response';

import { accountOwnerId, accountSessionCookie, signAccountSession } from './session';
import { normalizeEmail } from './store';

/** Deliberately loose: the address is an identifier here, not a contact channel. */
const EMAIL_PATTERN = /^[^\s@]+@[^\s@.]+(\.[^\s@.]+)+$/;

export const PASSWORD_MIN_LENGTH = 8;
export const PASSWORD_MAX_LENGTH = 200;
const EMAIL_MAX_LENGTH = 254;

export interface Credential {
  readonly email: string;
  readonly password: string;
}

/**
 * The `{ email, password }` in a parsed JSON body, normalised, or the reason
 * it is unusable. The reason names the field but never whether the email is
 * registered: that is the login route's business, and it does not tell either.
 */
export function readCredential(body: unknown): Credential | { readonly error: string } {
  if (typeof body !== 'object' || body === null) return { error: 'Expected { email, password }' };
  const { email, password } = body as { email?: unknown; password?: unknown };
  if (typeof email !== 'string' || typeof password !== 'string') {
    return { error: 'Expected { email, password }' };
  }
  const normalized = normalizeEmail(email);
  if (normalized.length > EMAIL_MAX_LENGTH || !EMAIL_PATTERN.test(normalized)) {
    return { error: 'Enter a valid email address' };
  }
  if (password.length < PASSWORD_MIN_LENGTH || password.length > PASSWORD_MAX_LENGTH) {
    return {
      error: `Password must be ${PASSWORD_MIN_LENGTH}-${PASSWORD_MAX_LENGTH} characters`,
    };
  }
  return { email: normalized, password };
}

/**
 * The answer `/api/auth/*` gives while `HOST_ACCOUNTS_ENABLED` is off: the
 * routes are not part of the deployment then, and an access-code deployment
 * must not look like it has accounts.
 */
export function accountsDisabledResponse(): NextResponse {
  return apiError('NOT_FOUND', 404, 'Not found');
}

/**
 * Sign the session for an account and answer with it as a cookie. A
 * deployment without `OPENMAIC_SECRET_KEY` cannot sign one, which is a server
 * error rather than a rejected credential (the startup log names the
 * variable).
 */
export function signedInResponse(account: {
  id: string;
  email: string;
  session_version: number;
}): NextResponse {
  const token = signAccountSession({
    uid: account.id,
    email: account.email,
    version: account.session_version,
  });
  if (!token) {
    return apiError(
      'INTERNAL_ERROR',
      500,
      'Account sessions are not configured on this server (OPENMAIC_SECRET_KEY is not set)',
    );
  }
  const response = apiSuccess({
    signedIn: true,
    email: account.email,
    ownerId: accountOwnerId(account.id),
  });
  response.headers.append('set-cookie', accountSessionCookie(token));
  return response;
}

/** The parsed JSON body, or the 400 for one that is not JSON. */
export async function readJsonBody(
  request: Request,
): Promise<{ body: unknown } | { response: NextResponse }> {
  try {
    return { body: await request.json() };
  } catch {
    return { response: apiError('INVALID_REQUEST', 400, 'Invalid JSON body') };
  }
}
