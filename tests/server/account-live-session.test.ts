/**
 * `verifyLiveAccountSession`: the check that can refuse a cookie this server
 * signed itself, because the account has moved its session version on.
 */
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import {
  resetAccountSessionWarningForTests,
  signAccountSession,
} from '@/lib/server/accounts/session';
import { verifyLiveAccountSession } from '@/lib/server/accounts/verify-live';

const SECRET = 'test-instance-secret-value-0123456789';

const mocks = vi.hoisted(() => ({ findAccountById: vi.fn() }));

vi.mock('@/lib/server/accounts/store', async (importOriginal) => {
  const actual = await importOriginal<typeof import('@/lib/server/accounts/store')>();
  return { ...actual, findAccountById: mocks.findAccountById };
});

function account(sessionVersion: number) {
  return {
    id: 'abc-123',
    email: 'learner@example.com',
    password_hash: 'scrypt$16384$8$1$c2FsdA==$aGFzaA==',
    session_version: sessionVersion,
  };
}

function token(version: number): string {
  return signAccountSession({ uid: 'abc-123', email: 'learner@example.com', version })!;
}

describe('verifyLiveAccountSession', () => {
  beforeEach(() => {
    process.env.OPENMAIC_SECRET_KEY = SECRET;
    mocks.findAccountById.mockReset();
    resetAccountSessionWarningForTests();
  });

  afterEach(() => {
    delete process.env.OPENMAIC_SECRET_KEY;
  });

  it('accepts a cookie of the account’s current generation', async () => {
    mocks.findAccountById.mockResolvedValue(account(3));

    await expect(verifyLiveAccountSession(token(3))).resolves.toEqual({
      uid: 'abc-123',
      email: 'learner@example.com',
      version: 3,
    });
    expect(mocks.findAccountById).toHaveBeenCalledWith('abc-123');
  });

  it('refuses a cookie from before a revocation', async () => {
    mocks.findAccountById.mockResolvedValue(account(4));

    await expect(verifyLiveAccountSession(token(3))).resolves.toBeNull();
  });

  it('refuses a cookie claiming a version the account has not reached', async () => {
    mocks.findAccountById.mockResolvedValue(account(1));

    await expect(verifyLiveAccountSession(token(2))).resolves.toBeNull();
  });

  it('refuses a cookie whose account is gone', async () => {
    mocks.findAccountById.mockResolvedValue(undefined);

    await expect(verifyLiveAccountSession(token(0))).resolves.toBeNull();
  });

  it('refuses the session when the database cannot be reached', async () => {
    mocks.findAccountById.mockRejectedValue(new Error('connection refused'));
    const logged = vi.spyOn(console, 'error').mockImplementation(() => {});

    await expect(verifyLiveAccountSession(token(0))).resolves.toBeNull();
    expect(logged).toHaveBeenCalled();
    logged.mockRestore();
  });

  it('refuses an absent or forged cookie without asking the database', async () => {
    await expect(verifyLiveAccountSession(undefined)).resolves.toBeNull();
    await expect(verifyLiveAccountSession('')).resolves.toBeNull();
    await expect(verifyLiveAccountSession('not.a.token')).resolves.toBeNull();
    expect(mocks.findAccountById).not.toHaveBeenCalled();
  });
});
