/**
 * The copy and the form rules behind the settings dialog's account block
 * (`account-settings.tsx`), kept out of the component so both can be checked
 * without rendering anything.
 *
 * The copy is inline, in the two languages the sign-in page carries
 * (`app/login/page.tsx`): account mode is this fork's, and its few strings are
 * not worth a key in all twelve locale files.
 */

/**
 * The same bounds `/api/auth/password` enforces
 * (`PASSWORD_MIN_LENGTH`/`PASSWORD_MAX_LENGTH` in `lib/server/accounts/api.ts`).
 * Repeated rather than imported: that module is server-only. A test keeps the
 * two in step.
 */
export const PASSWORD_MIN_LENGTH = 8;
export const PASSWORD_MAX_LENGTH = 200;

/** One language's strings. Keyed so a form rule can name the line it needs. */
export interface AccountCopy {
  readonly section: string;
  readonly signedInAs: string;
  readonly changePassword: string;
  readonly changePasswordHint: string;
  readonly currentPassword: string;
  readonly newPassword: string;
  readonly confirmPassword: string;
  readonly submit: string;
  readonly success: string;
  readonly missingCurrent: string;
  readonly shortPassword: string;
  readonly longPassword: string;
  readonly mismatch: string;
  readonly wrongCurrent: string;
  readonly rateLimited: string;
  readonly failed: string;
  readonly signOut: string;
}

export const ACCOUNT_COPY: Readonly<Record<'zh' | 'en', AccountCopy>> = {
  zh: {
    section: '账号',
    signedInAs: '当前登录邮箱',
    changePassword: '修改密码',
    changePasswordHint: `密码 ${PASSWORD_MIN_LENGTH}-${PASSWORD_MAX_LENGTH} 位。修改后其他设备需要重新登录。`,
    currentPassword: '当前密码',
    newPassword: '新密码',
    confirmPassword: '确认新密码',
    submit: '更新密码',
    success: '密码已更新，其他设备需要重新登录',
    missingCurrent: '请输入当前密码',
    shortPassword: `新密码至少 ${PASSWORD_MIN_LENGTH} 位`,
    longPassword: `新密码最多 ${PASSWORD_MAX_LENGTH} 位`,
    mismatch: '两次输入的新密码不一致',
    wrongCurrent: '当前密码不正确',
    rateLimited: '尝试过于频繁，请稍后再试',
    failed: '出错了，请稍后重试',
    signOut: '退出登录',
  },
  en: {
    section: 'Account',
    signedInAs: 'Signed in as',
    changePassword: 'Change password',
    changePasswordHint: `${PASSWORD_MIN_LENGTH}-${PASSWORD_MAX_LENGTH} characters. Other devices have to sign in again afterwards.`,
    currentPassword: 'Current password',
    newPassword: 'New password',
    confirmPassword: 'Confirm new password',
    submit: 'Update password',
    success: 'Password updated. Other devices have to sign in again',
    missingCurrent: 'Enter your current password',
    shortPassword: `New password must be at least ${PASSWORD_MIN_LENGTH} characters`,
    longPassword: `New password must be at most ${PASSWORD_MAX_LENGTH} characters`,
    mismatch: 'The two new passwords do not match',
    wrongCurrent: 'Current password is incorrect',
    rateLimited: 'Too many attempts. Try again in a few minutes',
    failed: 'Something went wrong. Please try again',
    signOut: 'Sign out',
  },
};

/** The copy for a locale, falling back to English for everything but Chinese. */
export function accountCopyFor(locale: string): AccountCopy {
  return ACCOUNT_COPY[locale.startsWith('zh') ? 'zh' : 'en'];
}

export interface PasswordDraft {
  readonly currentPassword: string;
  readonly newPassword: string;
  readonly confirmPassword: string;
}

/** The copy key naming what is wrong with a draft, or null when it can be sent. */
export type PasswordDraftError =
  | 'missingCurrent'
  | 'shortPassword'
  | 'longPassword'
  | 'mismatch'
  | null;

/**
 * What the browser can tell about a draft before asking the server. The
 * current password is only checked for being there — whether it is right is
 * the server's answer, and this must not hint at it.
 */
export function passwordDraftError(draft: PasswordDraft): PasswordDraftError {
  if (draft.currentPassword.length === 0) return 'missingCurrent';
  if (draft.newPassword.length < PASSWORD_MIN_LENGTH) return 'shortPassword';
  if (draft.newPassword.length > PASSWORD_MAX_LENGTH) return 'longPassword';
  if (draft.newPassword !== draft.confirmPassword) return 'mismatch';
  return null;
}

/** The copy key for a rejected `POST /api/auth/password`. */
export function passwordResponseError(
  status: number,
  errorCode?: string,
): 'wrongCurrent' | 'rateLimited' | 'failed' {
  if (errorCode === 'RATE_LIMITED' || status === 429) return 'rateLimited';
  // The route answers a wrong current password with the sign-in route's single
  // rejection, so 401 here can only mean the password or a session that has
  // since been revoked; either way the current password is what to retype.
  if (errorCode === 'INVALID_CREDENTIAL' || status === 401) return 'wrongCurrent';
  return 'failed';
}
