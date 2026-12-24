import { describe, expect, it } from 'vitest';

import {
  ACCOUNT_COPY,
  accountCopyFor,
  PASSWORD_MAX_LENGTH,
  PASSWORD_MIN_LENGTH,
  passwordDraftError,
  passwordResponseError,
  type PasswordDraft,
} from '@/components/settings/account-password-form';
import {
  PASSWORD_MAX_LENGTH as SERVER_MAX,
  PASSWORD_MIN_LENGTH as SERVER_MIN,
} from '@/lib/server/accounts/api';

function draft(patch: Partial<PasswordDraft> = {}): PasswordDraft {
  return {
    currentPassword: 'old-password',
    newPassword: 'new-password',
    confirmPassword: 'new-password',
    ...patch,
  };
}

describe('account settings: password form rules', () => {
  it('enforces the bounds the server enforces', () => {
    expect([PASSWORD_MIN_LENGTH, PASSWORD_MAX_LENGTH]).toEqual([SERVER_MIN, SERVER_MAX]);
  });

  it('accepts a draft the server would accept', () => {
    expect(passwordDraftError(draft())).toBeNull();
    expect(
      passwordDraftError(draft({ newPassword: 'a'.repeat(8), confirmPassword: 'a'.repeat(8) })),
    ).toBeNull();
    const longest = 'a'.repeat(PASSWORD_MAX_LENGTH);
    expect(
      passwordDraftError(draft({ newPassword: longest, confirmPassword: longest })),
    ).toBeNull();
  });

  it('asks for the current password before anything else', () => {
    // Even with the rest of the form unusable: the button that sends this
    // needs a current password, and naming the first problem is enough.
    expect(passwordDraftError(draft({ currentPassword: '', newPassword: 'short' }))).toBe(
      'missingCurrent',
    );
  });

  it('rejects a new password outside the server bounds', () => {
    expect(
      passwordDraftError(draft({ newPassword: 'a'.repeat(7), confirmPassword: 'a'.repeat(7) })),
    ).toBe('shortPassword');
    const tooLong = 'a'.repeat(PASSWORD_MAX_LENGTH + 1);
    expect(passwordDraftError(draft({ newPassword: tooLong, confirmPassword: tooLong }))).toBe(
      'longPassword',
    );
  });

  it('rejects a mistyped confirmation', () => {
    expect(passwordDraftError(draft({ confirmPassword: 'new-passwordd' }))).toBe('mismatch');
  });

  it('never judges the current password itself', () => {
    // A wrong current password is the server's answer; a draft carrying one is
    // sendable as far as the browser is concerned.
    expect(passwordDraftError(draft({ currentPassword: 'x' }))).toBeNull();
  });
});

describe('account settings: rejected password changes', () => {
  it('maps the routes answers onto the copy', () => {
    expect(passwordResponseError(401, 'INVALID_CREDENTIAL')).toBe('wrongCurrent');
    expect(passwordResponseError(429, 'RATE_LIMITED')).toBe('rateLimited');
    expect(passwordResponseError(400, 'INVALID_REQUEST')).toBe('failed');
    expect(passwordResponseError(500, 'INTERNAL_ERROR')).toBe('failed');
    expect(passwordResponseError(404, 'NOT_FOUND')).toBe('failed');
  });

  it('falls back to the status when the body carries no error code', () => {
    expect(passwordResponseError(401)).toBe('wrongCurrent');
    expect(passwordResponseError(429)).toBe('rateLimited');
    expect(passwordResponseError(503)).toBe('failed');
  });
});

describe('account settings: copy', () => {
  it('serves Chinese to the zh locales and English to the rest', () => {
    expect(accountCopyFor('zh-CN')).toBe(ACCOUNT_COPY.zh);
    expect(accountCopyFor('zh-TW')).toBe(ACCOUNT_COPY.zh);
    expect(accountCopyFor('en-US')).toBe(ACCOUNT_COPY.en);
    expect(accountCopyFor('ja-JP')).toBe(ACCOUNT_COPY.en);
  });

  it('carries the same keys in both languages', () => {
    expect(Object.keys(ACCOUNT_COPY.zh).sort()).toEqual(Object.keys(ACCOUNT_COPY.en).sort());
    for (const copy of [ACCOUNT_COPY.zh, ACCOUNT_COPY.en]) {
      for (const [key, value] of Object.entries(copy)) {
        expect(value, key).not.toBe('');
      }
    }
  });

  it('tells the user a password change signs their other devices out', () => {
    // That is what `/api/auth/password` does (it bumps `session_version`), and
    // somebody who is not told will read it as a bug.
    expect(ACCOUNT_COPY.zh.success).toContain('重新登录');
    expect(ACCOUNT_COPY.en.success).toMatch(/sign in again/);
  });
});
