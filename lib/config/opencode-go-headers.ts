/**
 * Request headers the OpenCode inference gateway requires.
 *
 * The Go plan's OpenAI-compatible endpoints
 * (`https://opencode.ai/inference/go/v1`, and the equivalent
 * `/inference/go/openai/v1`) refuse a request that carries no session id:
 *
 * ```json
 * {"type":"error","error":{"type":"MissingSessionID",
 *  "message":"Request is missing x-opencode-session and cannot be routed efficiently..."}}
 * ```
 *
 * The gateway also rejects a generic SDK User-Agent, so both headers are
 * attached here rather than inside one provider's transport — the same
 * host-matched seam as `app-attribution.ts`, so every SDK riding the shared
 * transport gets them for free. Requests to every other host are untouched.
 */

/**
 * Session id for this process: the gateway only asks that it be stable, so the
 * backend can route a conversation's turns consistently. One id per process
 * keeps that routing while carrying no user-identifying data (it is regenerated
 * on restart and shared by every request the process makes).
 */
const OPENCODE_SESSION_ID =
  typeof crypto !== 'undefined' && 'randomUUID' in crypto
    ? crypto.randomUUID()
    : `${Date.now()}-${Math.random().toString(36).slice(2)}`;

/** Header name exactly as the gateway's error message names it. */
export const OPENCODE_SESSION_HEADER = 'x-opencode-session';

/**
 * The product User-Agent the gateway accepts. Pinned rather than read from
 * package.json: this module is bundled for the browser too, and the gateway
 * only checks that the agent is a named product rather than a bare SDK.
 */
export const OPENCODE_USER_AGENT = 'openmaic/1.7.1';

/** The gateway host, and the path prefix its inference endpoints live under. */
const OPENCODE_HOST = 'opencode.ai';
const OPENCODE_GO_PATH_PREFIX = '/inference/go/';

function targetUrl(url: string | URL | RequestInfo): URL | undefined {
  const raw = typeof url === 'string' || url instanceof URL ? url : ((url as Request).url ?? '');
  try {
    // A `Request`'s url is absolute; bare strings may be relative (SDK
    // internals occasionally pass those), in which case there is no host to
    // match and the headers are simply skipped.
    return new URL(raw, 'https://placeholder.invalid');
  } catch {
    return undefined;
  }
}

/**
 * Whether the target is an OpenCode Go inference endpoint: the apex host (the
 * gateway has no subdomains) with the Go plan's path prefix, so the account's
 * other opencode.ai routes stay untouched.
 */
export function isOpenCodeGoEndpoint(url: string | URL | RequestInfo): boolean {
  const target = targetUrl(url);
  return (
    target?.hostname.toLowerCase() === OPENCODE_HOST &&
    target.pathname.startsWith(OPENCODE_GO_PATH_PREFIX)
  );
}

/**
 * Headers to merge into an outbound provider request. Returns `{}` (nothing to
 * merge) unless the target is an OpenCode Go endpoint.
 */
export function openCodeGoHeaders(url: string | URL | RequestInfo): Record<string, string> {
  return isOpenCodeGoEndpoint(url)
    ? { [OPENCODE_SESSION_HEADER]: OPENCODE_SESSION_ID, 'user-agent': OPENCODE_USER_AGENT }
    : {};
}

/**
 * Merge the gateway's headers into a `fetch` init, preserving whatever headers
 * shape the caller used (`Headers`, tuples array, or plain record —
 * `new Headers()` accepts all three). Returns the init untouched when the
 * target is not an OpenCode Go endpoint. A session id the caller already set
 * wins, so a future per-conversation id can override the process default.
 */
export function withOpenCodeGoInit<T extends RequestInit | undefined>(
  url: string | URL | RequestInfo,
  init: T,
): T {
  if (!isOpenCodeGoEndpoint(url)) return init;
  const headers = new Headers(init?.headers);
  if (!headers.has(OPENCODE_SESSION_HEADER)) {
    headers.set(OPENCODE_SESSION_HEADER, OPENCODE_SESSION_ID);
  }
  headers.set('user-agent', OPENCODE_USER_AGENT);
  return { ...init, headers } as T;
}
