/**
 * The deployment switch for this fork's account mode (`HOST_ACCOUNTS_ENABLED`).
 *
 * Unset — the upstream default — nothing here is in effect: no owner auth
 * method is registered, the proxy keeps its `ACCESS_CODE` gate, `/api/auth/*`
 * answers 404 and the shell shows no account identity. Set to `1` or `true`,
 * the deployment serves registration and sign-in from its own `maic_account`
 * table instead (see `./session.ts`, `./store.ts`, `./owner-auth.ts`).
 *
 * Read from the environment on each call rather than memoised: it is consulted
 * in the proxy, in route handlers and at boot, all of which may evaluate this
 * module in different bundles.
 */
export function hostAccountsEnabled(): boolean {
  const raw = process.env.HOST_ACCOUNTS_ENABLED?.trim().toLowerCase();
  return raw === '1' || raw === 'true';
}
