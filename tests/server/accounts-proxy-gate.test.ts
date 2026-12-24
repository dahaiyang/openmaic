import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { NextRequest } from 'next/server';

import { proxy } from '@/proxy';
import {
  ACCOUNT_SESSION_COOKIE,
  resetAccountSessionWarningForTests,
  signAccountSession,
} from '@/lib/server/accounts/session';

const SECRET = 'test-instance-secret-value-0123456789';

// The gate checks a session against the account it names, so the account is
// mocked here; the check itself is covered by
// tests/server/account-live-session.test.ts.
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

function request(path: string, cookie?: string): NextRequest {
  const headers = new Headers({ accept: 'text/html' });
  if (cookie !== undefined) headers.set('cookie', cookie);
  return new NextRequest(`http://localhost${path}`, { method: 'GET', headers });
}

function sessionCookie(version = 0): string {
  const token = signAccountSession({ uid: 'abc-123', email: 'learner@example.com', version })!;
  return `${ACCOUNT_SESSION_COOKIE}=${token}`;
}

describe('proxy account gate', () => {
  beforeEach(() => {
    process.env.HOST_ACCOUNTS_ENABLED = '1';
    process.env.OPENMAIC_SECRET_KEY = SECRET;
    mocks.findAccountById.mockReset();
    mocks.findAccountById.mockResolvedValue(account(0));
    resetAccountSessionWarningForTests();
  });

  afterEach(() => {
    delete process.env.HOST_ACCOUNTS_ENABLED;
    delete process.env.OPENMAIC_SECRET_KEY;
    delete process.env.ACCESS_CODE;
  });

  it('sends a signed-out page request to /login with where it was going', async () => {
    const response = await proxy(request('/workspace?view=library'));

    expect(response.status).toBe(307);
    const location = new URL(response.headers.get('location')!);
    expect(location.pathname).toBe('/login');
    expect(location.searchParams.get('next')).toBe('/workspace?view=library');
  });

  it('refuses a signed-out API request with 401 instead of redirecting it', async () => {
    const response = await proxy(request('/api/persistence'));

    expect(response.status).toBe(401);
  });

  it('lets a valid session through', async () => {
    const response = await proxy(request('/workspace', sessionCookie()));

    expect(response.status).toBe(200);
    expect(response.headers.get('location')).toBeNull();
  });

  it('treats a rejected session cookie as signed out', async () => {
    const response = await proxy(request('/workspace', `${ACCOUNT_SESSION_COOKIE}=not.a.token`));

    expect(response.status).toBe(307);
    expect(new URL(response.headers.get('location')!).pathname).toBe('/login');
  });

  it('treats a session the account has revoked as signed out', async () => {
    // The cookie is authentic and unexpired; the account has moved on from the
    // generation it was issued under (a sign-out, or a changed password).
    mocks.findAccountById.mockResolvedValue(account(1));

    const response = await proxy(request('/workspace', sessionCookie(0)));

    expect(response.status).toBe(307);
    expect(new URL(response.headers.get('location')!).pathname).toBe('/login');
  });

  it('treats a session whose account is gone as signed out', async () => {
    mocks.findAccountById.mockResolvedValue(undefined);

    const response = await proxy(request('/api/persistence', sessionCookie()));

    expect(response.status).toBe(401);
  });

  it('keeps the sign-in page and its routes public', async () => {
    for (const path of ['/login', '/api/auth/me', '/api/health', '/api/access-code/status']) {
      const response = await proxy(request(path));
      expect(response.status, path).toBe(200);
    }
  });

  it('gates /fixer behind the session rather than the access code', async () => {
    const signedOut = await proxy(request('/fixer'));
    expect(signedOut.status).toBe(307);
    const location = new URL(signedOut.headers.get('location')!);
    expect(location.pathname).toBe('/login');
    expect(location.searchParams.get('next')).toBe('/fixer');

    const signedIn = await proxy(request('/fixer', sessionCookie()));
    expect(signedIn.status).toBe(200);
    expect(signedIn.headers.get('x-middleware-rewrite')).toContain('host.docker.internal:8801');
  });

  it('refuses a /fixer path that would name another host instead of forwarding it', async () => {
    const response = await proxy(request('/fixer//evil.example.com/x', sessionCookie()));

    expect(response.status).toBe(400);
    expect(response.headers.get('x-middleware-rewrite')).toBeNull();
  });

  it('forwards to fixer without the forwarding headers the client sent', async () => {
    const forged = request('/fixer/analyze', sessionCookie());
    forged.headers.set('x-forwarded-for', '10.0.0.1');
    forged.headers.set('x-access-code', 'guessed');
    process.env.FIXER_ACCESS_CODE = 'fixer-code';

    const response = await proxy(forged);

    expect(response.status).toBe(200);
    expect(response.headers.get('x-middleware-rewrite')).toContain(
      'host.docker.internal:8801/analyze',
    );
    // The rewritten request's headers are named in the middleware override
    // header; the forwarding headers must not be among them.
    const overrides = response.headers.get('x-middleware-override-headers');
    expect(overrides).toContain('x-access-code');
    expect(overrides).not.toContain('x-forwarded-for');
    expect(response.headers.get('x-middleware-request-x-access-code')).toBe('fixer-code');
    delete process.env.FIXER_ACCESS_CODE;
  });

  it('mints no anonymous owner cookie, which no request would resolve to', async () => {
    const response = await proxy(request('/workspace', sessionCookie()));

    expect(response.headers.get('set-cookie')).toBeNull();
  });

  it('leaves the access-code gate in charge while the switch is off', async () => {
    delete process.env.HOST_ACCOUNTS_ENABLED;
    process.env.ACCESS_CODE = 'demo-code-that-is-long-enough';

    const api = await proxy(request('/api/persistence'));
    expect(api.status).toBe(401);

    // A page request is let through so the frontend can show its modal; it is
    // never redirected to /login.
    const page = await proxy(request('/workspace'));
    expect(page.status).toBe(200);
    expect(page.headers.get('location')).toBeNull();
  });
});
