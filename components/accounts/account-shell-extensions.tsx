'use client';

/**
 * Who the workspace shell says is signed in, for this fork's account mode.
 *
 * The shell's account block takes an `identity` slot
 * (`lib/workbench/shell-extensions.tsx`); without one it shows the local
 * learner profile, which is all a single-owner deployment has. This provider
 * fills it from `/api/auth/me` and nests inside the layout's empty provider,
 * so every other slot stays upstream's.
 *
 * Mounted only while `HOST_ACCOUNTS_ENABLED` is on (the root layout decides):
 * an access-code deployment must keep its local profile untouched.
 */

import { useEffect, useMemo, useState } from 'react';

import {
  WorkbenchShellExtensionsProvider,
  type WorkbenchShellIdentity,
} from '@/lib/workbench/shell-extensions';

interface Me {
  readonly signedIn: boolean;
  readonly email?: string;
}

export function AccountShellExtensions({ children }: { readonly children?: React.ReactNode }) {
  const [me, setMe] = useState<Me>({ signedIn: false });

  useEffect(() => {
    let cancelled = false;
    void (async () => {
      try {
        const response = await fetch('/api/auth/me', { cache: 'no-store' });
        const body = (await response.json()) as Me;
        if (!cancelled && body?.signedIn) setMe({ signedIn: true, email: body.email });
      } catch {
        // Keep the signed-out block; the proxy sends an unauthenticated
        // browser to /login on its next navigation anyway.
      }
    })();
    return () => {
      cancelled = true;
    };
  }, []);

  const identity = useMemo<WorkbenchShellIdentity>(
    () => ({
      signedIn: me.signedIn,
      // The local part reads as a name in the rail; the full address is the
      // detail line under it.
      name: me.email?.split('@')[0] || me.email,
      detail: me.email,
      // A full document load, not router.push: who owns this browser's
      // requests changes with the cookie, and every mounted course, library
      // and session in the current tree belongs to the owner before it. The
      // proxy re-gates the new document.
      /* eslint-disable @next/next/no-location-assign-relative-destination */
      signIn: { onSelect: () => (window.location.href = '/login') },
      onSignOut: async () => {
        try {
          await fetch('/api/auth/logout', { method: 'POST' });
        } finally {
          window.location.href = '/login';
        }
      },
      /* eslint-enable @next/next/no-location-assign-relative-destination */
    }),
    [me],
  );

  return (
    <WorkbenchShellExtensionsProvider value={{ identity }}>
      {children}
    </WorkbenchShellExtensionsProvider>
  );
}
