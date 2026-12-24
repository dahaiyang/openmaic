/**
 * `POST /api/auth/password` and the revocation it performs, and the revocation
 * `POST /api/auth/logout` performs. The store is mocked: what is under test is
 * the session a password change leaves behind, not Postgres.
 */
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import {
  ACCOUNT_SESSION_COOKIE,
  resetAccountSessionWarningForTests,
  signAccountSession,
  verifyAccountSession,
} from '@/lib/server/accounts/session';

const SECRET = 'test-instance-secret-value-0123456789';
const CURRENT = 'current-password';
const UID = 'abc-123';

const mocks = vi.hoisted(() => ({
  findAccountById: vi.fn(),
  updatePasswordAndBumpSessionVersion: vi.fn(),
  bumpSessionVersion: vi.fn(),
  cookie: { value: undefined as string | undefined },
}));

vi.mock('@/lib/server/accounts/store', async (importOriginal) => {
  const actual = await importOriginal<typeof import('@/lib/server/accounts/store')>();
  return {
    ...actual,
    ensureAccountsSchema: vi.fn(async () => undefined),
    findAccountById: mocks.findAccountById,
    updatePasswordAndBumpSessionVersion: mocks.updatePasswordAndBumpSessionVersion,
    bumpSessionVersion: mocks.bumpSessionVersion,
    hashPassword: vi.fn(async (password: string) => `hash:${password}`),
    verifyPassword: vi.fn(
      async (password: string, stored: string) => stored === `hash:${password}`,
    ),
  };
});

vi.mock('next/headers', () => ({
  cookies: async () => ({
    get: (name: string) =>
      name === ACCOUNT_SESSION_COOKIE && mocks.cookie.value !== undefined
        ? { name, value: mocks.cookie.value }
        : undefined,
  }),
}));

function account(sessionVersion: number) {
  return {
    id: UID,
    email: 'learner@example.com',
    password_hash: `hash:${CURRENT}`,
    session_version: sessionVersion,
  };
}

function token(version: number): string {
  return signAccountSession({ uid: UID, email: 'learner@example.com', version })!;
}

function passwordRequest(body: unknown): Request {
  return new Request('http://localhost/api/auth/password', {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify(body),
  });
}

/** A fresh copy of the route, so its module-level limiter starts empty. */
async function loadPassword() {
  vi.resetModules();
  return (await import('@/app/api/auth/password/route')).POST;
}

describe('POST /api/auth/password', () => {
  beforeEach(() => {
    process.env.HOST_ACCOUNTS_ENABLED = '1';
    process.env.OPENMAIC_SECRET_KEY = SECRET;
    mocks.findAccountById.mockReset();
    mocks.updatePasswordAndBumpSessionVersion.mockReset();
    mocks.findAccountById.mockResolvedValue(account(0));
    mocks.updatePasswordAndBumpSessionVersion.mockResolvedValue(1);
    mocks.cookie.value = token(0);
    resetAccountSessionWarningForTests();
  });

  afterEach(() => {
    delete process.env.HOST_ACCOUNTS_ENABLED;
    delete process.env.OPENMAIC_SECRET_KEY;
    mocks.cookie.value = undefined;
  });

  it('stores the new password and reissues the caller’s cookie at the new version', async () => {
    const POST = await loadPassword();

    const response = await POST(
      passwordRequest({ currentPassword: CURRENT, newPassword: 'a-new-password' }),
    );

    expect(response.status).toBe(200);
    expect(await response.json()).toMatchObject({ success: true, signedIn: true });
    expect(mocks.updatePasswordAndBumpSessionVersion).toHaveBeenCalledWith(
      UID,
      'hash:a-new-password',
    );

    const setCookie = response.headers.get('set-cookie')!;
    const reissued = setCookie.slice(`${ACCOUNT_SESSION_COOKIE}=`.length, setCookie.indexOf(';'));
    expect(verifyAccountSession(reissued)?.version).toBe(1);
    // The cookie the caller sent is a generation behind, which is what retires
    // every other session (see tests/server/account-live-session.test.ts).
    expect(verifyAccountSession(mocks.cookie.value)?.version).toBe(0);
  });

  it('refuses a wrong current password with the sign-in route’s answer', async () => {
    const POST = await loadPassword();

    const response = await POST(
      passwordRequest({ currentPassword: 'not-the-password', newPassword: 'a-new-password' }),
    );

    expect(response.status).toBe(401);
    expect(await response.json()).toMatchObject({ errorCode: 'INVALID_CREDENTIAL' });
    expect(mocks.updatePasswordAndBumpSessionVersion).not.toHaveBeenCalled();
  });

  it('refuses a request without a live session', async () => {
    const POST = await loadPassword();

    mocks.cookie.value = undefined;
    expect(
      (await POST(passwordRequest({ currentPassword: CURRENT, newPassword: 'a-new-password' })))
        .status,
    ).toBe(401);

    // A cookie the account has moved past is refused on the same terms.
    mocks.cookie.value = token(0);
    mocks.findAccountById.mockResolvedValue(account(2));
    expect(
      (await POST(passwordRequest({ currentPassword: CURRENT, newPassword: 'a-new-password' })))
        .status,
    ).toBe(401);
    expect(mocks.updatePasswordAndBumpSessionVersion).not.toHaveBeenCalled();
  });

  it('holds the new password to the sign-in length rules', async () => {
    const POST = await loadPassword();

    for (const newPassword of ['short', 'x'.repeat(201)]) {
      const response = await POST(passwordRequest({ currentPassword: CURRENT, newPassword }));
      expect(response.status, newPassword.length.toString()).toBe(400);
      expect(await response.json()).toMatchObject({ errorCode: 'INVALID_REQUEST' });
    }
    expect(mocks.updatePasswordAndBumpSessionVersion).not.toHaveBeenCalled();
  });

  it('rejects a body that is not { currentPassword, newPassword }', async () => {
    const POST = await loadPassword();

    for (const body of [{}, { currentPassword: CURRENT }, { newPassword: 'a-new-password' }, 42]) {
      expect((await POST(passwordRequest(body))).status).toBe(400);
    }
  });

  it('throttles guesses at the current password', async () => {
    const POST = await loadPassword();

    for (let attempt = 1; attempt <= 10; attempt += 1) {
      const response = await POST(
        passwordRequest({ currentPassword: `guess-${attempt}`, newPassword: 'a-new-password' }),
      );
      expect(response.status, `attempt ${attempt}`).toBe(401);
    }

    const limited = await POST(
      passwordRequest({ currentPassword: 'guess-11', newPassword: 'a-new-password' }),
    );
    expect(limited.status).toBe(429);
    expect(await limited.json()).toMatchObject({ errorCode: 'RATE_LIMITED' });
    expect(Number(limited.headers.get('Retry-After'))).toBeGreaterThan(0);
  });

  it('answers 404 while account mode is off', async () => {
    delete process.env.HOST_ACCOUNTS_ENABLED;
    const POST = await loadPassword();

    const response = await POST(
      passwordRequest({ currentPassword: CURRENT, newPassword: 'a-new-password' }),
    );
    expect(response.status).toBe(404);
  });
});

describe('POST /api/auth/logout', () => {
  beforeEach(() => {
    process.env.HOST_ACCOUNTS_ENABLED = '1';
    process.env.OPENMAIC_SECRET_KEY = SECRET;
    mocks.bumpSessionVersion.mockReset();
    mocks.bumpSessionVersion.mockResolvedValue(1);
    resetAccountSessionWarningForTests();
  });

  afterEach(() => {
    delete process.env.HOST_ACCOUNTS_ENABLED;
    delete process.env.OPENMAIC_SECRET_KEY;
  });

  function logoutRequest(cookie?: string): Request {
    const headers = new Headers();
    if (cookie !== undefined) headers.set('cookie', cookie);
    return new Request('http://localhost/api/auth/logout', { method: 'POST', headers });
  }

  it('revokes the account’s other sessions and clears the cookie', async () => {
    vi.resetModules();
    const { POST } = await import('@/app/api/auth/logout/route');

    const response = await POST(logoutRequest(`${ACCOUNT_SESSION_COOKIE}=${token(0)}`));

    expect(response.status).toBe(200);
    expect(mocks.bumpSessionVersion).toHaveBeenCalledWith(UID);
    expect(response.headers.get('set-cookie')).toContain('Max-Age=0');
  });

  it('clears the cookie without a revocation when none can be named', async () => {
    vi.resetModules();
    const { POST } = await import('@/app/api/auth/logout/route');

    for (const cookie of [undefined, `${ACCOUNT_SESSION_COOKIE}=not.a.token`]) {
      const response = await POST(logoutRequest(cookie));
      expect(response.status).toBe(200);
      expect(response.headers.get('set-cookie')).toContain('Max-Age=0');
    }
    expect(mocks.bumpSessionVersion).not.toHaveBeenCalled();
  });

  it('still clears the cookie when the revocation fails', async () => {
    vi.resetModules();
    const { POST } = await import('@/app/api/auth/logout/route');
    mocks.bumpSessionVersion.mockRejectedValue(new Error('connection refused'));
    const logged = vi.spyOn(console, 'error').mockImplementation(() => {});

    const response = await POST(logoutRequest(`${ACCOUNT_SESSION_COOKIE}=${token(0)}`));

    expect(response.status).toBe(200);
    expect(response.headers.get('set-cookie')).toContain('Max-Age=0');
    expect(logged).toHaveBeenCalled();
    logged.mockRestore();
  });
});
