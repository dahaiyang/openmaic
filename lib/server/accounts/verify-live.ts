/**
 * The session check that can say "no" to a cookie this server signed itself.
 *
 * {@link verifyAccountSession} proves a cookie is authentic and unexpired; that
 * is all a signature can prove, so on its own it cannot refuse a cookie whose
 * owner has since signed out or changed their password. This adds the one thing
 * it cannot: the account's current `session_version`, read from the database and
 * compared with the one the cookie carries.
 *
 * Node-only, and the store it reads builds its pool lazily, so importing this
 * opens no connection — the proxy imports it for every request and only the
 * requests with a cookie reach the database.
 */
import { createLogger } from '@/lib/logger';

import { verifyAccountSession } from './session';
import { findAccountById } from './store';

const log = createLogger('Accounts');

/** What a live session proves: an authentic cookie of the account's current generation. */
export interface LiveAccountSession {
  readonly uid: string;
  readonly email: string;
  readonly version: number;
}

/**
 * The session `token` currently proves, or `null`. Null covers every reason a
 * cookie is not usable: malformed, forged, expired, an account that is gone, a
 * version the account has moved past — and a database that cannot be reached,
 * which is deliberately fail-closed. A session is the gate in front of every
 * owner-scoped surface, so an unreachable database must not become "let them
 * in"; the logged error names the cause for an operator.
 */
export async function verifyLiveAccountSession(
  token: string | undefined | null,
): Promise<LiveAccountSession | null> {
  const session = verifyAccountSession(token);
  if (!session) return null;
  let account;
  try {
    account = await findAccountById(session.uid);
  } catch (error) {
    log.error('Could not check a session against its account, so it was refused:', error);
    return null;
  }
  if (!account || account.session_version !== session.version) return null;
  return { uid: session.uid, email: session.email, version: session.version };
}
