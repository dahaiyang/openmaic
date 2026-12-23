import { describe, expect, it, beforeEach, afterEach, vi } from 'vitest';

import {
  ACCOUNT_SESSION_COOKIE,
  ACCOUNT_SESSION_MAX_AGE_SECONDS,
  accountOwnerId,
  accountSessionCookie,
  clearedAccountSessionCookie,
  readSessionCookie,
  resetAccountSessionWarningForTests,
  signAccountSession,
  verifyAccountSession,
} from '@/lib/server/accounts/session';

const SECRET = 'test-instance-secret-value-0123456789';

describe('account session signing', () => {
  beforeEach(() => {
    process.env.OPENMAIC_SECRET_KEY = SECRET;
    resetAccountSessionWarningForTests();
  });

  afterEach(() => {
    delete process.env.OPENMAIC_SECRET_KEY;
    delete process.env.COOKIE_SECURE;
    vi.useRealTimers();
  });

  it('verifies a token it signed', () => {
    const token = signAccountSession({ uid: 'abc-123', email: 'learner@example.com' });
    expect(token).toBeTruthy();
    const session = verifyAccountSession(token);
    expect(session?.uid).toBe('abc-123');
    expect(session?.email).toBe('learner@example.com');
    expect(session?.exp).toBeGreaterThan(Math.floor(Date.now() / 1000));
  });

  it('rejects a tampered payload, signature and anything malformed', () => {
    const token = signAccountSession({ uid: 'abc-123', email: 'learner@example.com' })!;
    const [payload, signature] = token.split('.');
    const otherPayload = Buffer.from(
      JSON.stringify({ u: 'someone-else', e: 'other@example.com', x: 2_000_000_000 }),
      'utf8',
    ).toString('base64url');

    expect(verifyAccountSession(`${otherPayload}.${signature}`)).toBeNull();
    expect(verifyAccountSession(`${payload}.${signature.slice(0, -1)}A`)).toBeNull();
    expect(verifyAccountSession(payload)).toBeNull();
    expect(verifyAccountSession('')).toBeNull();
    expect(verifyAccountSession(undefined)).toBeNull();
    expect(verifyAccountSession('.abc')).toBeNull();
    expect(verifyAccountSession('abc.')).toBeNull();
  });

  it('rejects a token signed under a different secret', () => {
    const token = signAccountSession({ uid: 'abc-123', email: 'learner@example.com' })!;
    process.env.OPENMAIC_SECRET_KEY = `${SECRET}-rotated`;
    expect(verifyAccountSession(token)).toBeNull();
  });

  it('rejects an expired token', () => {
    vi.useFakeTimers();
    vi.setSystemTime(new Date('2026-01-01T00:00:00Z'));
    const token = signAccountSession({ uid: 'abc-123', email: 'learner@example.com' })!;
    vi.setSystemTime(
      new Date('2026-01-01T00:00:00Z').getTime() + ACCOUNT_SESSION_MAX_AGE_SECONDS * 1000,
    );
    expect(verifyAccountSession(token)).toBeNull();
  });

  it('refuses to sign or verify without an instance secret', () => {
    delete process.env.OPENMAIC_SECRET_KEY;
    const refused = vi.spyOn(console, 'error').mockImplementation(() => {});
    expect(signAccountSession({ uid: 'abc-123', email: 'learner@example.com' })).toBeNull();
    process.env.OPENMAIC_SECRET_KEY = SECRET;
    const token = signAccountSession({ uid: 'abc-123', email: 'learner@example.com' })!;
    delete process.env.OPENMAIC_SECRET_KEY;
    expect(verifyAccountSession(token)).toBeNull();
    refused.mockRestore();
  });

  it('serialises the cookie with the session attributes, and Secure only in production', () => {
    const token = signAccountSession({ uid: 'abc-123', email: 'learner@example.com' })!;
    const cookie = accountSessionCookie(token);
    expect(cookie.startsWith(`${ACCOUNT_SESSION_COOKIE}=${token}`)).toBe(true);
    expect(cookie).toContain('HttpOnly');
    expect(cookie).toContain('Path=/');
    expect(cookie).toContain('SameSite=Lax');
    expect(cookie).toContain(`Max-Age=${ACCOUNT_SESSION_MAX_AGE_SECONDS}`);
    // The test environment is not production, so no Secure attribute.
    expect(cookie).not.toContain('Secure');
    expect(clearedAccountSessionCookie()).toContain('Max-Age=0');
  });

  it('reads its own cookie out of a Cookie header', () => {
    expect(readSessionCookie(`a=1; ${ACCOUNT_SESSION_COOKIE}=token-value; b=2`)).toBe(
      'token-value',
    );
    expect(readSessionCookie(`${ACCOUNT_SESSION_COOKIE}=token-value`)).toBe('token-value');
    expect(readSessionCookie('other=1')).toBeUndefined();
    expect(readSessionCookie(`${ACCOUNT_SESSION_COOKIE}=`)).toBeUndefined();
    expect(readSessionCookie(null)).toBeUndefined();
    // A cookie whose name merely ends in the session name is not it.
    expect(readSessionCookie(`not_${ACCOUNT_SESSION_COOKIE}=token-value`)).toBeUndefined();
  });

  it('namespaces owner ids under user:', () => {
    expect(accountOwnerId('abc-123')).toBe('user:abc-123');
  });
});
