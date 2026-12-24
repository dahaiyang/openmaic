'use client';

/**
 * The account block in System settings, for this fork's account mode
 * (`HOST_ACCOUNTS_ENABLED`): which email this browser is signed in as, a
 * password change, and a way out.
 *
 * It asks `/api/auth/me` and renders nothing unless the answer is
 * `signedIn: true` — on an access-code deployment the auth routes 404 and this
 * block stays absent, which is the same thing the workspace rail does
 * (`components/accounts/account-shell-extensions.tsx`).
 *
 * The rail already carries a sign-out; it is repeated here because the
 * settings dialog is where somebody looks for their account, and on a narrow
 * screen the rail's account button is not always in reach.
 */

import { useCallback, useEffect, useState } from 'react';
import { Loader2, LogOut, UserRound } from 'lucide-react';

import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { useI18n } from '@/lib/hooks/use-i18n';

import {
  accountCopyFor,
  passwordDraftError,
  passwordResponseError,
  type PasswordDraft,
} from './account-password-form';

const EMPTY_DRAFT: PasswordDraft = {
  currentPassword: '',
  newPassword: '',
  confirmPassword: '',
};

export function AccountSettings() {
  const { locale } = useI18n();
  const copy = accountCopyFor(locale);

  // `undefined` until the session check answers: neither the block nor its
  // absence is shown while it is in flight.
  const [email, setEmail] = useState<string | undefined>(undefined);
  const [draft, setDraft] = useState<PasswordDraft>(EMPTY_DRAFT);
  const [error, setError] = useState('');
  const [notice, setNotice] = useState('');
  const [submitting, setSubmitting] = useState(false);
  const [signingOut, setSigningOut] = useState(false);

  useEffect(() => {
    let cancelled = false;
    void (async () => {
      try {
        const response = await fetch('/api/auth/me', { cache: 'no-store' });
        const body = (await response.json()) as { signedIn?: boolean; email?: string };
        if (!cancelled && body?.signedIn) setEmail(body.email ?? '');
      } catch {
        // Account mode off, or the request failed: leave the block out rather
        // than show an account section that cannot do anything.
      }
    })();
    return () => {
      cancelled = true;
    };
  }, []);

  const update = useCallback((patch: Partial<PasswordDraft>) => {
    setDraft((current) => ({ ...current, ...patch }));
    setError('');
    setNotice('');
  }, []);

  async function handleSubmit(event: React.FormEvent) {
    event.preventDefault();
    if (submitting) return;
    const invalid = passwordDraftError(draft);
    if (invalid) {
      setNotice('');
      setError(copy[invalid]);
      return;
    }
    setError('');
    setNotice('');
    setSubmitting(true);
    try {
      const response = await fetch('/api/auth/password', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          currentPassword: draft.currentPassword,
          newPassword: draft.newPassword,
        }),
      });
      if (response.ok) {
        // The answer carries a cookie at the account's new session generation,
        // so this browser stays signed in while every other one is signed out.
        setDraft(EMPTY_DRAFT);
        setNotice(copy.success);
        return;
      }
      const body = (await response.json().catch(() => ({}))) as { errorCode?: string };
      setError(copy[passwordResponseError(response.status, body?.errorCode)]);
    } catch {
      setError(copy.failed);
    } finally {
      setSubmitting(false);
    }
  }

  async function handleSignOut() {
    if (signingOut) return;
    setSigningOut(true);
    try {
      await fetch('/api/auth/logout', { method: 'POST' });
    } catch {
      // Sign-out is best effort on the server; the cookie-bearing browser
      // still leaves for the sign-in page, which re-checks the session.
    } finally {
      // A full document load, not router.push: the whole mounted tree belongs
      // to the owner this cookie named.
      // eslint-disable-next-line @next/next/no-location-assign-relative-destination
      window.location.href = '/login';
    }
  }

  if (email === undefined) return null;

  return (
    <div className="rounded-xl border bg-muted/20 p-4" data-testid="settings-account">
      <div className="flex items-center justify-between gap-4">
        <div className="flex min-w-0 items-center gap-2.5">
          <div className="rounded-md bg-primary/10 p-1.5 text-primary">
            <UserRound className="h-4 w-4" />
          </div>
          <div className="min-w-0">
            <h3 className="text-sm font-semibold">{copy.section}</h3>
            <p className="truncate text-xs text-muted-foreground">
              {copy.signedInAs}
              {email ? `: ${email}` : ''}
            </p>
          </div>
        </div>
        <Button
          variant="outline"
          size="sm"
          className="shrink-0"
          data-testid="settings-account-sign-out"
          disabled={signingOut}
          onClick={handleSignOut}
        >
          {signingOut ? (
            <Loader2 className="mr-1.5 h-3.5 w-3.5 animate-spin" />
          ) : (
            <LogOut className="mr-1.5 h-3.5 w-3.5" />
          )}
          {copy.signOut}
        </Button>
      </div>

      <form onSubmit={handleSubmit} className="mt-4 space-y-3 border-t pt-4">
        <div>
          <Label className="text-sm font-medium">{copy.changePassword}</Label>
          <p className="mt-0.5 text-xs leading-relaxed text-muted-foreground">
            {copy.changePasswordHint}
          </p>
        </div>
        <div className="grid gap-2 sm:grid-cols-3">
          <Input
            type="password"
            autoComplete="current-password"
            aria-label={copy.currentPassword}
            placeholder={copy.currentPassword}
            className="h-9 text-sm"
            value={draft.currentPassword}
            disabled={submitting}
            onChange={(event) => update({ currentPassword: event.target.value })}
          />
          <Input
            type="password"
            autoComplete="new-password"
            aria-label={copy.newPassword}
            placeholder={copy.newPassword}
            className="h-9 text-sm"
            value={draft.newPassword}
            disabled={submitting}
            onChange={(event) => update({ newPassword: event.target.value })}
          />
          <Input
            type="password"
            autoComplete="new-password"
            aria-label={copy.confirmPassword}
            placeholder={copy.confirmPassword}
            className="h-9 text-sm"
            value={draft.confirmPassword}
            disabled={submitting}
            onChange={(event) => update({ confirmPassword: event.target.value })}
          />
        </div>
        <div className="flex items-center gap-3">
          <Button type="submit" size="sm" disabled={submitting}>
            {submitting ? <Loader2 className="mr-1.5 h-3.5 w-3.5 animate-spin" /> : null}
            {copy.submit}
          </Button>
          {error ? <p className="text-xs text-destructive">{error}</p> : null}
          {notice ? <p className="text-xs text-muted-foreground">{notice}</p> : null}
        </div>
      </form>
    </div>
  );
}
