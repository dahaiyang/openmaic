/**
 * `/fixer` 反代的目标 URL 与转发头（见 `proxy.ts`）。
 *
 * 反代把 `/fixer/*` 原样转给宿主机上的 homework-fixer，并注入它的 access code。
 * 这意味着「目标主机」必须由本文件决定，而不是由请求路径决定：`new URL('//x/y',
 * base)` 会把 `//x` 当成主机名，于是一个 `/fixer//evil.example.com/x` 就能把
 * `X-Access-Code` 送到站外。所以这里先按字面拒绝可疑路径，构造之后再断言
 * origin 没变——两道都过不去就返回 null，由调用方答 400，绝不把请求发出去。
 *
 * 纯函数、无依赖：proxy 在每个请求上调用它，也方便单测（见
 * `tests/server/fixer-proxy.test.ts`）。
 */

/** homework-fixer 在宿主机上的地址（容器里经 host-gateway 可达）。 */
export const FIXER_ORIGIN = 'http://host.docker.internal:8801';

const FIXER_HOSTNAME = 'host.docker.internal';

/** `/fixer` 前缀本身。 */
const FIXER_PREFIX = '/fixer';

/**
 * 客户端自带的转发头：fixer 若用它们做限速、审计或拼绝对 URL，就会信到一个
 * 客户端可以随便写的值上。本层不重写它们，只删掉。`host` 同样删（否则 fixer
 * 会看到本站域名）。
 */
export const FIXER_STRIPPED_HEADERS = [
  'x-forwarded-for',
  'x-forwarded-host',
  'x-forwarded-proto',
  'x-forwarded-port',
  'x-real-ip',
  'forwarded',
  'host',
] as const;

/**
 * 去掉 `/fixer` 前缀后的反代目标，或 `null`——路径不能安全地还原成 fixer 上的
 * 一个路径时。`search` 是 `request.nextUrl.search`（含前导 `?` 或空串）。
 */
export function buildFixerTarget(pathname: string, search: string): string | null {
  if (pathname !== FIXER_PREFIX && !pathname.startsWith(`${FIXER_PREFIX}/`)) return null;
  const raw = pathname === FIXER_PREFIX ? '/' : pathname.slice(FIXER_PREFIX.length) || '/';

  // `//x` 会被解析成主机名；`\` 被 WHATWG 规范化成 `/`，于是 `/\x` 等同 `//x`；
  // 控制字符会在构造前被剥掉，可能把以上两种写法藏过这次检查。
  if (!raw.startsWith('/') || raw.startsWith('//')) return null;
  if (/[\\\x00-\x1f]/.test(raw)) return null;

  let url: URL;
  try {
    url = new URL(raw + search, FIXER_ORIGIN);
  } catch {
    return null;
  }
  // 字面检查之后再复核一次解析结果：主机只能是 fixer 自己。
  if (url.origin !== FIXER_ORIGIN || url.hostname !== FIXER_HOSTNAME) return null;
  return url.toString();
}

/**
 * 转发给 fixer 的请求头：拷贝客户端的，删掉它控制不了的那些（见
 * {@link FIXER_STRIPPED_HEADERS}），再覆盖式写入 fixer 的 access code——浏览器
 * 永远不需要知道它，客户端的同名头也覆盖不掉。
 */
export function fixerForwardHeaders(source: Headers, accessCode: string | undefined): Headers {
  const headers = new Headers(source);
  for (const name of FIXER_STRIPPED_HEADERS) headers.delete(name);
  headers.set('x-access-code', accessCode ?? '');
  return headers;
}
