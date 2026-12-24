import { describe, expect, it } from 'vitest';

import { buildFixerTarget, FIXER_ORIGIN, fixerForwardHeaders } from '@/lib/server/fixer-proxy';

describe('buildFixerTarget', () => {
  it('maps the /fixer root and its subpaths onto the fixer origin', () => {
    expect(buildFixerTarget('/fixer', '')).toBe(`${FIXER_ORIGIN}/`);
    expect(buildFixerTarget('/fixer/', '')).toBe(`${FIXER_ORIGIN}/`);
    expect(buildFixerTarget('/fixer/analyze', '')).toBe(`${FIXER_ORIGIN}/analyze`);
    expect(buildFixerTarget('/fixer/static/app.js', '')).toBe(`${FIXER_ORIGIN}/static/app.js`);
  });

  it('carries the query string through', () => {
    expect(buildFixerTarget('/fixer/analyze', '?x=1')).toBe(`${FIXER_ORIGIN}/analyze?x=1`);
    expect(buildFixerTarget('/fixer', '?a=1&b=2')).toBe(`${FIXER_ORIGIN}/?a=1&b=2`);
  });

  it('refuses a path that would name another host', () => {
    // `//host/x` and `/\host/x` are both authority forms to the URL parser, and
    // a request built from one would carry the fixer access code off-site.
    for (const pathname of [
      '/fixer//evil.example.com/x',
      '/fixer/\\evil.example.com/x',
      '/fixer/\\\\evil.example.com/x',
      '/fixer//',
    ]) {
      expect(buildFixerTarget(pathname, ''), pathname).toBeNull();
    }
  });

  it('refuses a path carrying a control character', () => {
    // The URL parser strips these before parsing, so a NUL, tab or newline
    // between the prefix and `//host` could otherwise smuggle an authority past
    // the check above.
    for (const code of [0x00, 0x09, 0x0a, 0x0d, 0x1f]) {
      const pathname = `/fixer/${String.fromCharCode(code)}//evil.example.com`;
      expect(buildFixerTarget(pathname, ''), code.toString(16)).toBeNull();
    }
  });

  it('refuses a path that is not under /fixer at all', () => {
    expect(buildFixerTarget('/fixers/x', '')).toBeNull();
    expect(buildFixerTarget('/workspace', '')).toBeNull();
  });

  it('keeps an encoded separator on the fixer origin instead of resolving it', () => {
    // %2f is not a path separator to the URL parser, so this stays one path
    // segment on the fixer host; what matters is that the host is still fixer's.
    const target = buildFixerTarget('/fixer/%2f%2fevil.example.com', '');
    expect(target).not.toBeNull();
    expect(new URL(target!).origin).toBe(FIXER_ORIGIN);
    expect(new URL(target!).hostname).toBe('host.docker.internal');
  });
});

describe('fixerForwardHeaders', () => {
  it('drops the forwarding headers the client controls', () => {
    const headers = fixerForwardHeaders(
      new Headers({
        'X-Forwarded-For': '10.0.0.1',
        'X-Forwarded-Host': 'evil.example.com',
        'X-Forwarded-Proto': 'http',
        'X-Forwarded-Port': '80',
        'X-Real-IP': '10.0.0.1',
        Forwarded: 'for=10.0.0.1;host=evil.example.com',
        Accept: 'text/html',
      }),
      'fixer-code',
    );

    expect(headers.get('x-forwarded-for')).toBeNull();
    expect(headers.get('x-forwarded-host')).toBeNull();
    expect(headers.get('x-forwarded-proto')).toBeNull();
    expect(headers.get('x-forwarded-port')).toBeNull();
    expect(headers.get('x-real-ip')).toBeNull();
    expect(headers.get('forwarded')).toBeNull();
    expect(headers.get('host')).toBeNull();
    // Everything else is forwarded as it came.
    expect(headers.get('accept')).toBe('text/html');
  });

  it('overwrites the access code a client sends, in any case', () => {
    const headers = fixerForwardHeaders(
      new Headers({ 'x-access-code': 'guessed', 'X-ACCESS-CODE': 'guessed-too' }),
      'fixer-code',
    );

    expect(headers.get('X-Access-Code')).toBe('fixer-code');
    expect(headers.get('x-access-code')).toBe('fixer-code');
  });

  it('sends an empty access code when none is configured', () => {
    expect(fixerForwardHeaders(new Headers(), undefined).get('x-access-code')).toBe('');
  });
});
