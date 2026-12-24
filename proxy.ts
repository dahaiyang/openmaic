import { NextRequest, NextResponse } from 'next/server';

import {
  DEPRECATED_PROVIDER_HEADERS,
  PROVIDER_MIGRATION_URL,
} from '@/lib/config/provider-migration';
import { verifyAccessTokenEdge } from '@/lib/server/access-token-edge';
import { hostAccountsEnabled } from '@/lib/server/accounts/enabled';
import { ACCOUNT_SESSION_COOKIE } from '@/lib/server/accounts/session';
import { verifyLiveAccountSession } from '@/lib/server/accounts/verify-live';
import { buildFixerTarget, fixerForwardHeaders } from '@/lib/server/fixer-proxy';
import {
  anonymousOwnerForNavigation,
  type NavigationIdentity,
} from '@/lib/server/identity/navigation';
import { isWorkbenchEntryEnabled } from '@/lib/workbench/entry-gate';

/**
 * Let the request through, carrying the anonymous owner a page request
 * establishes: the cookie is set on the page response, and the forwarded
 * request carries it too, so the page and every request it sends resolve one
 * owner (see `lib/server/identity/navigation.ts`).
 */
function next(request: NextRequest, identity: NavigationIdentity | undefined): NextResponse {
  if (!identity) return NextResponse.next();
  const headers = new Headers(request.headers);
  headers.set('cookie', identity.requestCookie);
  const response = NextResponse.next({ request: { headers } });
  response.headers.append('set-cookie', identity.setCookie);
  return response;
}

/** `/api/v1/*` answers in the Runtime contract's error shape, every other route in the app's. */
function apiError(pathname: string, status: number, contractCode: string, message: string) {
  return NextResponse.json(
    pathname.startsWith('/api/v1/')
      ? { error: { code: contractCode, message } }
      : { success: false, errorCode: 'INVALID_REQUEST', error: message },
    { status },
  );
}

/**
 * In account mode (`HOST_ACCOUNTS_ENABLED`), the paths a signed-out browser
 * may still reach: the sign-in page and the routes behind it, the health
 * check, and the access-code endpoints, whose status answer (`enabled:false`)
 * is what keeps the access-code modal from appearing over the sign-in page.
 */
function isPublicAccountPath(pathname: string): boolean {
  return (
    pathname === '/login' ||
    pathname === '/api/health' ||
    pathname.startsWith('/api/auth/') ||
    pathname.startsWith('/api/access-code/')
  );
}

/**
 * Whether the request carries a session the account still honours: an authentic
 * cookie whose version matches `maic_account.session_version`
 * (`lib/server/accounts/verify-live.ts`). The database round trip is what makes
 * signing out and changing the password revoke the cookies already issued; it
 * only happens for requests that actually carry a cookie, and an unreachable
 * database answers "no".
 */
function hasAccountSession(request: NextRequest): Promise<boolean> {
  return verifyLiveAccountSession(request.cookies.get(ACCOUNT_SESSION_COOKIE)?.value).then(
    (session) => session !== null,
  );
}

/** Send a signed-out browser to the sign-in page, and back here afterwards. */
function redirectToLogin(request: NextRequest, next: string): NextResponse {
  const url = new URL('/login', request.url);
  url.searchParams.set('next', next);
  return NextResponse.redirect(url);
}

export async function proxy(request: NextRequest) {
  const { pathname } = request.nextUrl;
  // This fork's account mode replaces the access-code gate below: every path
  // but the sign-in ones needs a signed `maic_account` cookie. Unset, nothing
  // in this function behaves differently from upstream.
  const accounts = hostAccountsEnabled();

  // This machine-only route verifies its own signed gateway request.
  if (pathname === '/api/sandbox/preview/resolve') return NextResponse.next();

  if (
    (pathname === '/workbench' || pathname.startsWith('/workbench/')) &&
    !isWorkbenchEntryEnabled()
  ) {
    return new NextResponse('Not found', { status: 404 });
  }

  // --- /fixer: 同域反代到宿主机上的 homework-fixer（子路径单点登录） ---
  // 不要在这里做 /fixer -> /fixer/ 的重定向：Next 自己会把 /fixer/ 归一化回
  // /fixer（308, trailingSlash:false），两者相撞会变成无限重定向。
  // 所以 /fixer 和 /fixer/ 都直接当 fixer 根处理；fixer 前端已改成不依赖尾斜杠。
  if (pathname === '/fixer' || pathname.startsWith('/fixer/')) {
    if (accounts) {
      // 账号制：错题集只对登录用户开放（工作区侧栏里的入口也只在登录后出现）。
      if (!(await hasAccountSession(request))) return redirectToLogin(request, '/fixer');
    } else {
      const fixerCode = process.env.ACCESS_CODE;
      const token = request.cookies.get('openmaic_access')?.value;
      const authed = !fixerCode || (token ? await verifyAccessTokenEdge(token, fixerCode) : false);
      if (!authed) {
        // 未登录（无有效 access cookie）→ 回首页输码，不在 /fixer/ 下暴露内容
        return NextResponse.redirect(new URL('/', request.url));
      }
    }
    // 去掉 /fixer 前缀后原样转给 fixer；fixer 的 ACCESS_CODE 由服务端注入，
    // 浏览器永远不需要知道它（顺带也避免它出现在 URL/日志里）。目标主机由
    // lib/server/fixer-proxy.ts 决定而不是由路径拼出来：还原不出 fixer 上的一个
    // 路径时答 400，不把请求（连同 access code）发到别处去。
    const dest = buildFixerTarget(pathname, request.nextUrl.search);
    if (!dest) return new NextResponse(null, { status: 400 });
    const headers = fixerForwardHeaders(request.headers, process.env.FIXER_ACCESS_CODE);
    return NextResponse.rewrite(dest, { request: { headers } });
  }

  // One anonymous owner per browser, established on the page response before
  // any API request can mint its own. Account mode mints nothing: its
  // registration turns the anonymous fallback off, so the cookie would serve
  // no request and would only become a claim candidate to clear again.
  const identity = accounts
    ? undefined
    : anonymousOwnerForNavigation({
        method: request.method,
        headers: request.headers,
        pathname,
      });

  // Keep the existing access gate ahead of migration errors.
  const forward = () => {
    if (pathname.startsWith('/api/') && pathname !== '/api/health') {
      const deprecated = DEPRECATED_PROVIDER_HEADERS.filter((name) => request.headers.has(name));
      if (deprecated.length) {
        return apiError(
          pathname,
          400,
          'INVALID_REQUEST',
          `Remove deprecated provider headers: ${deprecated.join(', ')}. Configure providers and slots in OpenMAIC instead. Migration: ${PROVIDER_MIGRATION_URL}`,
        );
      }
    }
    return next(request, identity);
  };

  // Account mode: the session cookie is the gate, and the access-code branch
  // below is skipped entirely — an account deployment has no ACCESS_CODE, and
  // falling through to it would let everybody in.
  if (accounts) {
    if (isPublicAccountPath(pathname)) return forward();
    if (await hasAccountSession(request)) return forward();
    if (pathname.startsWith('/api/')) {
      return apiError(pathname, 401, 'UNAUTHENTICATED', 'Sign in required');
    }
    return redirectToLogin(request, pathname + request.nextUrl.search);
  }

  const accessCode = process.env.ACCESS_CODE;
  if (!accessCode) {
    return forward();
  }

  // Whitelist: access-code endpoints, health check
  if (pathname.startsWith('/api/access-code/') || pathname === '/api/health') {
    return forward();
  }

  // Check cookie — validate HMAC signature, not just existence
  const cookie = request.cookies.get('openmaic_access');
  if (cookie?.value && (await verifyAccessTokenEdge(cookie.value, accessCode))) {
    return forward();
  }

  // API requests without valid cookie → 401
  if (pathname.startsWith('/api/')) {
    return apiError(pathname, 401, 'UNAUTHENTICATED', 'Access code required');
  }

  // Page requests → let through, frontend shows modal
  return next(request, identity);
}

export const config = {
  // The duplex machine route authenticates its signed descriptor itself. Proxy
  // forwarding buffers POST bodies and would deadlock a bidirectional stream.
  matcher: ['/((?!_next/static|_next/image|favicon.ico|logos/|api/sandbox/preview/tunnel$).*)'],
};
