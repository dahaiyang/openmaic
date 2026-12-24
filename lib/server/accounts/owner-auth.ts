/**
 * The owner auth method behind this fork's accounts.
 *
 * Every owner-scoped surface asks one question — who is making this request?
 * — and core answers it from the registered methods
 * (`lib/server/identity/registry.ts`). With `HOST_ACCOUNTS_ENABLED` on, the
 * answer comes from the signed `maic_account` cookie: its account is a
 * `kind: 'user'` owner holding `course:publish`, so a signed-in person owns
 * their own library and may publish from it.
 *
 * No cookie at all is `not-applicable`; a cookie that is present but
 * unusable (bad signature, expired, no instance secret to check it with, or a
 * session the account has since revoked) is `invalid`, so a broken credential is
 * refused with a 401 rather than quietly becoming some other identity.
 */
import { OWNER_ROLES } from '@/lib/server/identity/types';
import type {
  OwnerAuthMethod,
  OwnerAuthMethodResult,
  OwnerAuthRequest,
  StoredOwnerDescription,
} from '@/lib/server/identity/types';

import {
  ACCOUNT_SESSION_COOKIE,
  accountOwnerId,
  readSessionCookie,
  verifyAccountSession,
} from './session';
import { findAccountById } from './store';

const ACCOUNT_ROLES: ReadonlySet<string> = new Set<string>([OWNER_ROLES.coursePublish]);

/** The owner id prefix every account owner carries (see {@link accountOwnerId}). */
const ACCOUNT_OWNER_PREFIX = 'user:';

async function resultForToken(token: string | undefined): Promise<OwnerAuthMethodResult> {
  if (!token) return { status: 'not-applicable' };
  const session = verifyAccountSession(token);
  if (!session) return { status: 'invalid', reason: 'account session cookie rejected' };
  // The signature only proves this server issued the cookie. Whether the
  // account still honours that session is a fact about the account, so it is
  // read here: signing out and changing the password both move the version on,
  // which retires every cookie issued before. A database this cannot reach
  // refuses the session rather than trusting it.
  let account;
  try {
    account = await findAccountById(session.uid);
  } catch {
    return { status: 'invalid', reason: 'account session could not be checked' };
  }
  if (!account || account.session_version !== session.version) {
    return { status: 'invalid', reason: 'session has been revoked' };
  }
  return {
    status: 'authenticated',
    principal: {
      ownerId: accountOwnerId(session.uid),
      kind: 'user',
      roles: ACCOUNT_ROLES,
      assurance: 'verified',
      channel: 'web',
    },
  };
}

async function authenticate(req: OwnerAuthRequest): Promise<OwnerAuthMethodResult> {
  return resultForToken(readSessionCookie(req.headers.get('cookie')));
}

/**
 * Server Actions have no `Request`: cookies are read through `next/headers`.
 * Imported lazily so the proxy, which imports the session module beside this
 * one, never pulls a route-only module into its bundle.
 */
async function authenticateFromContext(): Promise<OwnerAuthMethodResult> {
  const { cookies } = await import('next/headers');
  const store = await cookies();
  return resultForToken(store.get(ACCOUNT_SESSION_COOKIE)?.value);
}

/**
 * What a stored `user:<id>` owner is, for work that holds only the id (an
 * agent run, a claim). Classified from the id itself, as the contract
 * requires: nothing is looked up, so a deleted account's stored work keeps the
 * same description.
 */
function describeStoredOwner(ownerId: string): StoredOwnerDescription | undefined {
  return ownerId.startsWith(ACCOUNT_OWNER_PREFIX)
    ? { kind: 'user', roles: ACCOUNT_ROLES }
    : undefined;
}

export const accountOwnerAuthMethod: OwnerAuthMethod = {
  name: 'account-session',
  authenticate,
  authenticateFromContext,
  describeStoredOwner,
};
