/**
 * The throttles in front of `/api/auth/login` and `/api/auth/register`.
 *
 * The store is mocked: these assert the limiter's arithmetic and the responses
 * around it, not Postgres. Password hashing is mocked too — the real scrypt cost
 * is the point of the route and would make a hundred attempts take minutes.
 */
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import { resetAccountSessionWarningForTests } from '@/lib/server/accounts/session';

const PASSWORD = 'correct horse battery';
const EMAIL = 'learner@example.com';

const mocks = vi.hoisted(() => ({
  findAccountByEmail: vi.fn(),
  createAccount: vi.fn(),
}));

vi.mock('@/lib/server/accounts/store', async (importOriginal) => {
  const actual = await importOriginal<typeof import('@/lib/server/accounts/store')>();
  return {
    ...actual,
    ensureAccountsSchema: vi.fn(async () => undefined),
    findAccountByEmail: mocks.findAccountByEmail,
    findAccountById: vi.fn(async () => undefined),
    createAccount: mocks.createAccount,
    hashPassword: vi.fn(async (password: string) => `hash:${password}`),
    verifyPassword: vi.fn(
      async (password: string, stored: string) => stored === `hash:${password}`,
    ),
  };
});

function account(email = EMAIL) {
  return { id: 'acc-1', email, password_hash: `hash:${PASSWORD}`, session_version: 0 };
}

function loginRequest(email: string, password: string): Request {
  return new Request('http://localhost/api/auth/login', {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ email, password }),
  });
}

function registerRequest(email: string, forwardedFor?: string): Request {
  const headers: Record<string, string> = { 'content-type': 'application/json' };
  if (forwardedFor) headers['x-forwarded-for'] = forwardedFor;
  return new Request('http://localhost/api/auth/register', {
    method: 'POST',
    headers,
    body: JSON.stringify({ email, password: PASSWORD }),
  });
}

/** A fresh copy of the route, so its module-level limiter starts empty. */
async function loadLogin() {
  vi.resetModules();
  return (await import('@/app/api/auth/login/route')).POST;
}

async function loadRegister() {
  vi.resetModules();
  return (await import('@/app/api/auth/register/route')).POST;
}

describe('sign-in throttling', () => {
  beforeEach(() => {
    process.env.HOST_ACCOUNTS_ENABLED = '1';
    process.env.OPENMAIC_SECRET_KEY = 'test-instance-secret-value-0123456789';
    delete process.env.TRUST_PROXY_HEADERS;
    mocks.findAccountByEmail.mockReset();
    mocks.createAccount.mockReset();
    resetAccountSessionWarningForTests();
  });

  afterEach(() => {
    delete process.env.HOST_ACCOUNTS_ENABLED;
    delete process.env.OPENMAIC_SECRET_KEY;
    delete process.env.TRUST_PROXY_HEADERS;
  });

  it('refuses a 16th attempt on one address, with no trusted proxy anywhere', async () => {
    mocks.findAccountByEmail.mockResolvedValue(account());
    const POST = await loadLogin();

    for (let attempt = 1; attempt <= 15; attempt += 1) {
      const response = await POST(loginRequest(EMAIL, 'wrong-password'));
      expect(response.status, `attempt ${attempt}`).toBe(401);
    }

    const limited = await POST(loginRequest(EMAIL, 'wrong-password'));
    expect(limited.status).toBe(429);
    expect(await limited.json()).toMatchObject({ errorCode: 'RATE_LIMITED' });
    expect(Number(limited.headers.get('Retry-After'))).toBeGreaterThan(0);
  });

  it('counts attempts per address, so one address does not spend another’s budget', async () => {
    mocks.findAccountByEmail.mockResolvedValue(account());
    const POST = await loadLogin();

    for (let attempt = 1; attempt <= 16; attempt += 1) {
      await POST(loginRequest(EMAIL, 'wrong-password'));
    }

    const other = await POST(loginRequest('someone.else@example.com', 'wrong-password'));
    expect(other.status).toBe(401);
  });

  it('throttles an unregistered address identically, so the 429 is not a prober', async () => {
    mocks.findAccountByEmail.mockResolvedValue(undefined);
    const POST = await loadLogin();

    for (let attempt = 1; attempt <= 15; attempt += 1) {
      const response = await POST(loginRequest('nobody@example.com', 'wrong-password'));
      expect(response.status, `attempt ${attempt}`).toBe(401);
    }

    const limited = await POST(loginRequest('nobody@example.com', 'wrong-password'));
    expect(limited.status).toBe(429);
    expect(await limited.json()).toMatchObject({ errorCode: 'RATE_LIMITED' });
  });

  it('normalises the address before counting, so case does not buy more attempts', async () => {
    mocks.findAccountByEmail.mockResolvedValue(account());
    const POST = await loadLogin();

    for (let attempt = 1; attempt <= 15; attempt += 1) {
      await POST(loginRequest(EMAIL, 'wrong-password'));
    }

    const limited = await POST(loginRequest(' Learner@Example.COM ', 'wrong-password'));
    expect(limited.status).toBe(429);
  });

  it('clears the address’s history on a successful sign-in', async () => {
    mocks.findAccountByEmail.mockResolvedValue(account());
    const POST = await loadLogin();

    for (let attempt = 1; attempt <= 14; attempt += 1) {
      expect((await POST(loginRequest(EMAIL, 'wrong-password'))).status).toBe(401);
    }

    const signedIn = await POST(loginRequest(EMAIL, PASSWORD));
    expect(signedIn.status).toBe(200);
    expect(signedIn.headers.get('set-cookie')).toContain('maic_account=');

    // The budget is whole again: fifteen more wrong attempts, none of them 429.
    for (let attempt = 1; attempt <= 15; attempt += 1) {
      expect((await POST(loginRequest(EMAIL, 'wrong-password'))).status, `after ${attempt}`).toBe(
        401,
      );
    }
  });

  it('still applies the per-client throttle behind a trusted proxy', async () => {
    process.env.TRUST_PROXY_HEADERS = 'true';
    mocks.findAccountByEmail.mockResolvedValue(account());
    const POST = await loadLogin();

    // Ten per minute per client: the eleventh is refused before the address
    // budget (fifteen per fifteen minutes) is spent.
    for (let attempt = 1; attempt <= 10; attempt += 1) {
      const request = loginRequest(`learner${attempt}@example.com`, 'wrong-password');
      request.headers.set('x-forwarded-for', '203.0.113.9');
      expect((await POST(request)).status, `attempt ${attempt}`).toBe(401);
    }

    const request = loginRequest('learner11@example.com', 'wrong-password');
    request.headers.set('x-forwarded-for', '203.0.113.9');
    expect((await POST(request)).status).toBe(429);
  });
});

describe('registration throttling', () => {
  beforeEach(() => {
    process.env.HOST_ACCOUNTS_ENABLED = '1';
    process.env.OPENMAIC_SECRET_KEY = 'test-instance-secret-value-0123456789';
    delete process.env.TRUST_PROXY_HEADERS;
    mocks.findAccountByEmail.mockReset();
    mocks.createAccount.mockReset();
    mocks.findAccountByEmail.mockResolvedValue(undefined);
    mocks.createAccount.mockImplementation(async (email: string) => account(email));
    resetAccountSessionWarningForTests();
  });

  afterEach(() => {
    delete process.env.HOST_ACCOUNTS_ENABLED;
    delete process.env.OPENMAIC_SECRET_KEY;
    delete process.env.TRUST_PROXY_HEADERS;
  });

  it('refuses a ninth registration from one client behind a trusted proxy', async () => {
    process.env.TRUST_PROXY_HEADERS = 'true';
    const POST = await loadRegister();

    for (let attempt = 1; attempt <= 8; attempt += 1) {
      const response = await POST(registerRequest(`new${attempt}@example.com`, '203.0.113.9'));
      expect(response.status, `attempt ${attempt}`).toBe(200);
    }

    const limited = await POST(registerRequest('new9@example.com', '203.0.113.9'));
    expect(limited.status).toBe(429);
    expect(await limited.json()).toMatchObject({ errorCode: 'RATE_LIMITED' });
    expect(Number(limited.headers.get('Retry-After'))).toBeGreaterThan(0);

    // Another client has its own budget.
    const elsewhere = await POST(registerRequest('new10@example.com', '198.51.100.4'));
    expect(elsewhere.status).toBe(200);
  });

  it('leaves registration unthrottled without a trusted proxy, as upstream does', async () => {
    const POST = await loadRegister();

    for (let attempt = 1; attempt <= 12; attempt += 1) {
      const response = await POST(registerRequest(`new${attempt}@example.com`));
      expect(response.status, `attempt ${attempt}`).toBe(200);
    }
  });
});
