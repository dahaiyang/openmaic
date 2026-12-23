import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { NextRequest } from 'next/server';

import { proxy } from '@/proxy';
import {
  ACCOUNT_SESSION_COOKIE,
  resetAccountSessionWarningForTests,
  signAccountSession,
} from '@/lib/server/accounts/session';

const SECRET = 'test-instance-secret-value-0123456789';

function request(path: string, cookie?: string): NextRequest {
  const headers = new Headers({ accept: 'text/html' });
  if (cookie !== undefined) headers.set('cookie', cookie);
  return new NextRequest(`http://localhost${path}`, { method: 'GET', headers });
}

function sessionCookie(): string {
  const token = signAccountSession({ uid: 'abc-123', email: 'learner@example.com' })!;
  return `${ACCOUNT_SESSION_COOKIE}=${token}`;
}

describe('proxy account gate', () => {
  beforeEach(() => {
    process.env.HOST_ACCOUNTS_ENABLED = '1';
    process.env.OPENMAIC_SECRET_KEY = SECRET;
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
