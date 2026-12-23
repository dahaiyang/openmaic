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

export const runtime = 'nodejs';

export async function POST(request: Request) {
  if (!hostAccountsEnabled()) return accountsDisabledResponse();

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
