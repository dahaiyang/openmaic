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

/** The values {@link hostAccountsEnabled} reads as a deliberate setting. */
const ACCEPTED_VALUES = ['1', 'true', '0', 'false'];

/**
 * Why `HOST_ACCOUNTS_ENABLED` is unusable, or `null` when it is unset or one of
 * the four values above.
 *
 * `hostAccountsEnabled()` answers false for everything it does not recognise, so
 * `yes`, `on` or `ture` would turn account mode *off* — and a deployment that
 * dropped `ACCESS_CODE` because it has accounts would then serve the whole
 * library to anybody who reaches the port. A typo must stop the process
 * (`lib/server/instrumentation-node.ts`) rather than silently become a public
 * site, so this reports it instead of guessing what was meant.
 */
export function hostAccountsEnvProblem(): string | null {
  const raw = process.env.HOST_ACCOUNTS_ENABLED;
  if (raw === undefined) return null;
  const normalized = raw.trim().toLowerCase();
  if (normalized === '' || ACCEPTED_VALUES.includes(normalized)) return null;
  return (
    `HOST_ACCOUNTS_ENABLED must be ${ACCEPTED_VALUES.join(', ')} or unset, not ` +
    `"${raw.trim().slice(0, 40)}". Any other value turns account mode off, which would ` +
    'serve this deployment to everybody who can reach it.'
  );
}
