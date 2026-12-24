import { readdirSync, readFileSync } from 'node:fs';
import { basename, resolve } from 'node:path';
import { describe, expect, it } from 'vitest';

describe('credential security notices', () => {
  it('renders the hint from the shared API key field', () => {
    const source = readFileSync(
      resolve(process.cwd(), 'components/settings/server-settings.tsx'),
      'utf8',
    );
    expect(source).toContain('export function CredentialStorageHint');
    expect(source).toContain('<CredentialStorageHint />');
  });

  /**
   * Panels whose password input is not a credential this deployment stores and
   * replays, so the hint ("saved encrypted … the operator of this deployment
   * can access it") would be false there.
   *
   * - `server-settings.tsx` defines the hint and renders it from the shared field.
   * - `account-settings.tsx` changes an account's own password. It is scrypt-hashed
   *   on the way in and never read back (`lib/server/accounts/store.ts`); the panel
   *   says what is true of it instead — that every other session is signed out.
   */
  const exemptPanels = new Set(['server-settings.tsx', 'account-settings.tsx']);

  it('covers every password input in settings panels', () => {
    const files = readdirSync(resolve(process.cwd(), 'components/settings'), {
      recursive: true,
      withFileTypes: true,
    })
      .filter((entry) => entry.isFile() && entry.name.endsWith('.tsx'))
      .map((entry) => resolve(entry.parentPath, entry.name));
    for (const file of files) {
      const source = readFileSync(file, 'utf8');
      if (!/type\s*=\s*(?:["']password["']|\{[^}]*["']password["'][^}]*\})/.test(source)) continue;
      if (exemptPanels.has(basename(file))) continue;
      expect(source, `${file} must render CredentialStorageHint`).toMatch(
        /<CredentialStorageHint\b/,
      );
    }
  });

  it('uses credential-neutral wording', () => {
    const locale = JSON.parse(
      readFileSync(resolve(process.cwd(), 'lib/i18n/locales/en-US.json'), 'utf8'),
    ) as { settings: { credentialStorageHint: string; credentialStorageHintDetail: string } };
    expect(locale.settings.credentialStorageHint).toContain('Encrypted');
    expect(locale.settings.credentialStorageHintDetail).toContain('operator');
  });
});
