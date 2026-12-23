import { describe, expect, it } from 'vitest';

import { hashPassword, normalizeEmail, verifyPassword } from '@/lib/server/accounts/store';

describe('account password hashing', () => {
  it('verifies the password it hashed and nothing else', async () => {
    const stored = await hashPassword('correct horse battery');
    expect(stored.startsWith('scrypt$16384$8$1$')).toBe(true);
    expect(await verifyPassword('correct horse battery', stored)).toBe(true);
    expect(await verifyPassword('correct horse batterz', stored)).toBe(false);
    expect(await verifyPassword('', stored)).toBe(false);
  });

  it('salts every hash, so the same password stores differently', async () => {
    const [first, second] = await Promise.all([
      hashPassword('same-password'),
      hashPassword('same-password'),
    ]);
    expect(first).not.toBe(second);
    expect(await verifyPassword('same-password', first)).toBe(true);
    expect(await verifyPassword('same-password', second)).toBe(true);
  });

  it('fails a stored string it cannot read instead of throwing', async () => {
    for (const stored of [
      '',
      'plaintext',
      'scrypt$16384$8$1$onlyfiveparts',
      'bcrypt$16384$8$1$c2FsdA==$aGFzaA==',
      'scrypt$notanumber$8$1$c2FsdA==$aGFzaA==',
      // Out of the accepted cost range: a tampered row must not pin a CPU.
      'scrypt$99999999$8$1$c2FsdA==$aGFzaA==',
      'scrypt$16384$8$1$$aGFzaA==',
    ]) {
      expect(await verifyPassword('correct horse battery', stored)).toBe(false);
    }
  });

  it('normalises emails to the stored form', () => {
    expect(normalizeEmail('  Learner@Example.COM ')).toBe('learner@example.com');
  });
});
