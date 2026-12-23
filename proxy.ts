import { NextRequest, NextResponse } from 'next/server';

import {
  DEPRECATED_PROVIDER_HEADERS,
  PROVIDER_MIGRATION_URL,
} from '@/lib/config/provider-migration';
import { verifyAccessTokenEdge } from '@/lib/server/access-token-edge';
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

export async function proxy(request: NextRequest) {
  const { pathname } = request.nextUrl;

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
    const fixerCode = process.env.ACCESS_CODE;
    const token = request.cookies.get('openmaic_access')?.value;
    const authed = !fixerCode || (token ? await verifyAccessTokenEdge(token, fixerCode) : false);
    if (!authed) {
      // 未登录（无有效 access cookie）→ 回首页输码，不在 /fixer/ 下暴露内容
      return NextResponse.redirect(new URL('/', request.url));
    }
    // 去掉 /fixer 前缀后原样转给 fixer；fixer 的 ACCESS_CODE 由服务端注入，
    // 浏览器永远不需要知道它（顺带也避免它出现在 URL/日志里）。
    const target = pathname === '/fixer' ? '/' : pathname.slice('/fixer'.length) || '/';
    const dest = new URL(target + request.nextUrl.search, 'http://host.docker.internal:8801');
    const headers = new Headers(request.headers);
    headers.set('X-Access-Code', process.env.FIXER_ACCESS_CODE ?? '');
    headers.delete('host');
    return NextResponse.rewrite(dest, { request: { headers } });
  }

  // One anonymous owner per browser, established on the page response before
  // any API request can mint its own.
  const identity = anonymousOwnerForNavigation({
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
