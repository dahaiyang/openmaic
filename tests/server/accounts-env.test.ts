/**
 * `HOST_ACCOUNTS_ENABLED`: what turns account mode on, and what the boot
 * refuses rather than reading as "off" (see `lib/server/accounts/enabled.ts`).
 */
import { afterEach, describe, expect, it } from 'vitest';

import { hostAccountsEnabled, hostAccountsEnvProblem } from '@/lib/server/accounts/enabled';

describe('HOST_ACCOUNTS_ENABLED', () => {
  afterEach(() => {
    delete process.env.HOST_ACCOUNTS_ENABLED;
  });

  it('is on for 1 and true, in any case or padding', () => {
    for (const raw of ['1', 'true', 'TRUE', ' true ', 'True']) {
      process.env.HOST_ACCOUNTS_ENABLED = raw;
      expect(hostAccountsEnabled(), raw).toBe(true);
      expect(hostAccountsEnvProblem(), raw).toBeNull();
    }
  });

  it('is off for the values that deliberately say so', () => {
    for (const raw of ['0', 'false', 'FALSE', ' 0 ', '']) {
      process.env.HOST_ACCOUNTS_ENABLED = raw;
      expect(hostAccountsEnabled(), raw).toBe(false);
      expect(hostAccountsEnvProblem(), raw).toBeNull();
    }
  });

  it('is off and unproblematic when unset, the upstream default', () => {
    delete process.env.HOST_ACCOUNTS_ENABLED;
    expect(hostAccountsEnabled()).toBe(false);
    expect(hostAccountsEnvProblem()).toBeNull();
  });

  it('reports any other value, naming it, instead of reading it as off', () => {
    for (const raw of ['yes', 'on', 'ture', 'enabled', '2', 'y']) {
      process.env.HOST_ACCOUNTS_ENABLED = raw;
      const problem = hostAccountsEnvProblem();
      expect(problem, raw).toContain('HOST_ACCOUNTS_ENABLED');
      expect(problem, raw).toContain(raw);
      // The switch itself still answers false: the boot check is what stops a
      // deployment from serving on that answer.
      expect(hostAccountsEnabled(), raw).toBe(false);
    }
  });

  it('bounds how much of an unusable value it quotes back', () => {
    process.env.HOST_ACCOUNTS_ENABLED = 'x'.repeat(500);
    const problem = hostAccountsEnvProblem()!;
    expect(problem).toContain('x'.repeat(40));
    expect(problem).not.toContain('x'.repeat(41));
  });
});
