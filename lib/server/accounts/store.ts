/**
 * The account table behind this fork's sign-in: email, password hash, nothing
 * else.
 *
 * It lives in the deployment's own Postgres (`DATABASE_URL`) beside the course
 * stores, in a table of its own (`maic_account`) created on demand, so adding
 * accounts needs no migration step. Passwords are stored as scrypt hashes with
 * a per-account salt; the stored string carries its own parameters, so a later
 * cost increase can re-hash without a second format.
 */
import { randomBytes, scrypt, timingSafeEqual } from 'node:crypto';

import { Pool } from 'pg';

/** The error `createAccount` throws when the email is already registered. */
export const EMAIL_TAKEN = 'EMAIL_TAKEN';

export interface AccountRow {
  readonly id: string;
  readonly email: string;
  readonly password_hash: string;
  /**
   * The generation of this account's sessions. A signed cookie carries the
   * version it was issued under, and anything older is refused, so signing out
   * or changing the password invalidates every cookie already handed out (see
   * `./session.ts`, `./verify-live.ts`).
   */
  readonly session_version: number;
}

interface AccountsState {
  pool?: Pool;
  schema?: Promise<void>;
}

// Next can evaluate this module in several bundles of one process (the
// instrumentation hook and the route handlers); they must share one pool.
const STATE_KEY = Symbol.for('openmaic.accounts.store');
const globalState = globalThis as typeof globalThis & { [STATE_KEY]?: AccountsState };
function state(): AccountsState {
  return (globalState[STATE_KEY] ??= {});
}

function connectionString(): string {
  const url = process.env.DATABASE_URL?.trim();
  if (!url) throw new Error('DATABASE_URL is not set, so accounts have nowhere to live.');
  return url;
}

/** The accounts pool. Small: sign-in is one query, not a workload. */
export function accountsPool(): Pool {
  const current = state();
  current.pool ??= new Pool({
    connectionString: connectionString(),
    max: 4,
    connectionTimeoutMillis: 10_000,
  });
  return current.pool;
}

/**
 * Create the account table if it is not there yet, once per process. Called at
 * boot (`lib/server/instrumentation-node.ts`) and again by the first route
 * that touches an account, so a process that booted before the switch was
 * turned on still works. A failed attempt is not cached: the next caller
 * retries.
 */
export function ensureAccountsSchema(): Promise<void> {
  const current = state();
  current.schema ??= (async () => {
    await accountsPool().query(
      `CREATE TABLE IF NOT EXISTS maic_account (
         id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
         email text UNIQUE NOT NULL,
         password_hash text NOT NULL,
         session_version integer NOT NULL DEFAULT 0,
         created_at timestamptz NOT NULL DEFAULT now()
       )`,
    );
    // Separately, for a table created before sessions could be revoked: the
    // CREATE above is a no-op then, so the column has to be added on its own.
    await accountsPool().query(
      'ALTER TABLE maic_account ADD COLUMN IF NOT EXISTS session_version integer NOT NULL DEFAULT 0',
    );
  })().catch((error) => {
    current.schema = undefined;
    throw error;
  });
  return current.schema;
}

/** Lowercased and trimmed; the stored form, and what every lookup compares. */
export function normalizeEmail(email: string): string {
  return email.trim().toLowerCase();
}

export async function createAccount(email: string, passwordHash: string): Promise<AccountRow> {
  await ensureAccountsSchema();
  try {
    const { rows } = await accountsPool().query<AccountRow>(
      `INSERT INTO maic_account (email, password_hash)
       VALUES ($1, $2)
       RETURNING id, email, password_hash, session_version`,
      [email, passwordHash],
    );
    return rows[0];
  } catch (error) {
    // 23505 unique_violation: somebody registered this email first, possibly
    // between the lookup and this insert.
    if ((error as { code?: string }).code === '23505') throw new Error(EMAIL_TAKEN);
    throw error;
  }
}

export async function findAccountByEmail(email: string): Promise<AccountRow | undefined> {
  await ensureAccountsSchema();
  const { rows } = await accountsPool().query<AccountRow>(
    'SELECT id, email, password_hash, session_version FROM maic_account WHERE email = $1',
    [email],
  );
  return rows[0];
}

export async function findAccountById(id: string): Promise<AccountRow | undefined> {
  await ensureAccountsSchema();
  const { rows } = await accountsPool().query<AccountRow>(
    'SELECT id, email, password_hash, session_version FROM maic_account WHERE id = $1',
    [id],
  );
  return rows[0];
}

/**
 * Invalidate every session already issued for this account by moving it to the
 * next version; returns the new version, or `undefined` for an account that is
 * not there. Signing out does this, so a leaked cookie stops working the moment
 * its owner signs out on any device.
 */
export async function bumpSessionVersion(accountId: string): Promise<number | undefined> {
  await ensureAccountsSchema();
  const { rows } = await accountsPool().query<{ session_version: number }>(
    `UPDATE maic_account SET session_version = session_version + 1
     WHERE id = $1
     RETURNING session_version`,
    [accountId],
  );
  return rows[0]?.session_version;
}

/**
 * Store a new password hash and invalidate the sessions issued under the old
 * one, in one statement: a change of password must not leave a cookie from
 * before it valid, and two statements could leave the password changed with the
 * old sessions still alive.
 */
export async function updatePasswordAndBumpSessionVersion(
  accountId: string,
  passwordHash: string,
): Promise<number | undefined> {
  await ensureAccountsSchema();
  const { rows } = await accountsPool().query<{ session_version: number }>(
    `UPDATE maic_account
     SET password_hash = $2, session_version = session_version + 1
     WHERE id = $1
     RETURNING session_version`,
    [accountId, passwordHash],
  );
  return rows[0]?.session_version;
}

/** scrypt cost parameters, written into every stored hash. */
const SCRYPT_N = 16384;
const SCRYPT_R = 8;
const SCRYPT_P = 1;
const SCRYPT_KEYLEN = 64;
const SALT_BYTES = 16;

/**
 * One scrypt derivation on the thread pool. Promisified by hand: the typed
 * `promisify` overload drops the options argument, and the cost parameters
 * have to be the ones the stored string names.
 */
function derive(
  password: string,
  salt: Buffer,
  n: number,
  r: number,
  p: number,
  keylen: number,
): Promise<Buffer> {
  return new Promise((resolve, reject) => {
    scrypt(
      password,
      salt,
      keylen,
      {
        N: n,
        r,
        p,
        // 128 * N * r is scrypt's working set (16 MiB at these parameters); the
        // default 32 MiB cap leaves no room for a raised N later.
        maxmem: 256 * n * r,
      },
      (error, derived) => (error ? reject(error) : resolve(derived)),
    );
  });
}

/** `scrypt$<N>$<r>$<p>$<saltBase64>$<hashBase64>`. */
export async function hashPassword(password: string): Promise<string> {
  const salt = randomBytes(SALT_BYTES);
  const hash = await derive(password, salt, SCRYPT_N, SCRYPT_R, SCRYPT_P, SCRYPT_KEYLEN);
  return [
    'scrypt',
    SCRYPT_N,
    SCRYPT_R,
    SCRYPT_P,
    salt.toString('base64'),
    hash.toString('base64'),
  ].join('$');
}

/**
 * Whether `password` is the one behind `stored`. False for a stored string
 * this code cannot read (a format from elsewhere, a truncated row) rather than
 * throwing: that is a failed sign-in, not a broken server.
 */
export async function verifyPassword(password: string, stored: string): Promise<boolean> {
  const parts = stored.split('$');
  if (parts.length !== 6 || parts[0] !== 'scrypt') return false;
  const n = Number(parts[1]);
  const r = Number(parts[2]);
  const p = Number(parts[3]);
  if (!Number.isInteger(n) || !Number.isInteger(r) || !Number.isInteger(p)) return false;
  // Bound the work a stored row can ask for, so a tampered row cannot pin a CPU.
  if (n < 1024 || n > 1 << 20 || r < 1 || r > 32 || p < 1 || p > 16) return false;
  let salt: Buffer;
  let expected: Buffer;
  try {
    salt = Buffer.from(parts[4], 'base64');
    expected = Buffer.from(parts[5], 'base64');
  } catch {
    return false;
  }
  if (salt.length === 0 || expected.length === 0) return false;
  let actual: Buffer;
  try {
    actual = await derive(password, salt, n, r, p, expected.length);
  } catch {
    return false;
  }
  return actual.length === expected.length && timingSafeEqual(actual, expected);
}
