import { describe, expect, it } from 'vitest';

import {
  OPENCODE_SESSION_HEADER,
  OPENCODE_USER_AGENT,
  isOpenCodeGoEndpoint,
  openCodeGoHeaders,
  withOpenCodeGoInit,
} from '@/lib/config/opencode-go-headers';

describe('OpenCode Go endpoint matching', () => {
  it.each([
    'https://opencode.ai/inference/go/v1/chat/completions',
    'https://opencode.ai/inference/go/v1/models',
    'https://opencode.ai/inference/go/openai/v1/chat/completions',
    'https://OPENCODE.ai/inference/go/v1/models',
  ])('matches the Go plan inference endpoints (%s)', (url) => {
    expect(isOpenCodeGoEndpoint(url)).toBe(true);
    expect(openCodeGoHeaders(url)).toEqual({
      [OPENCODE_SESSION_HEADER]: expect.any(String),
      'user-agent': OPENCODE_USER_AGENT,
    });
  });

  it.each([
    // Another plan's inference path, and the site's other routes.
    'https://opencode.ai/inference/pro/v1/chat/completions',
    'https://opencode.ai/console/go',
    // Suffix/prefix lookalikes must NOT match.
    'https://evil-opencode.ai/inference/go/v1',
    'https://opencode.ai.evil.com/inference/go/v1',
    'https://api.openai.com/v1/chat/completions',
    // Non-absolute targets have no host to match.
    'relative/path',
    '',
  ])('leaves every other target untouched (%s)', (url) => {
    expect(isOpenCodeGoEndpoint(url)).toBe(false);
    expect(openCodeGoHeaders(url)).toEqual({});
  });

  it('accepts Request objects', () => {
    expect(isOpenCodeGoEndpoint(new Request('https://opencode.ai/inference/go/v1'))).toBe(true);
    expect(isOpenCodeGoEndpoint(new Request('https://api.openai.com/v1'))).toBe(false);
  });

  it('keeps one stable session id for the process', () => {
    const first = openCodeGoHeaders('https://opencode.ai/inference/go/v1')[OPENCODE_SESSION_HEADER];
    const second = openCodeGoHeaders('https://opencode.ai/inference/go/openai/v1/models')[
      OPENCODE_SESSION_HEADER
    ];
    expect(first).toBeTruthy();
    expect(second).toBe(first);
  });
});

describe('withOpenCodeGoInit', () => {
  const gatewayUrl = 'https://opencode.ai/inference/go/v1/chat/completions';

  it('adds both headers while preserving an existing Headers instance', () => {
    const init = { method: 'POST', headers: new Headers({ Authorization: 'Bearer k' }) };
    const out = withOpenCodeGoInit(gatewayUrl, init);
    expect(new Headers(out.headers).get(OPENCODE_SESSION_HEADER)).toBeTruthy();
    expect(new Headers(out.headers).get('user-agent')).toBe(OPENCODE_USER_AGENT);
    expect(new Headers(out.headers).get('Authorization')).toBe('Bearer k');
    expect(out.method).toBe('POST');
  });

  it('merges into plain-record headers', () => {
    const out = withOpenCodeGoInit(gatewayUrl, { headers: { Authorization: 'Bearer k' } });
    expect(new Headers(out.headers).get(OPENCODE_SESSION_HEADER)).toBeTruthy();
    expect(new Headers(out.headers).get('Authorization')).toBe('Bearer k');
  });

  it('merges into tuple-array headers', () => {
    const out = withOpenCodeGoInit(gatewayUrl, { headers: [['Authorization', 'Bearer k']] });
    expect(new Headers(out.headers).get(OPENCODE_SESSION_HEADER)).toBeTruthy();
    expect(new Headers(out.headers).get('Authorization')).toBe('Bearer k');
  });

  it('handles an undefined init', () => {
    const out = withOpenCodeGoInit(gatewayUrl, undefined as RequestInit | undefined);
    expect(new Headers(out?.headers).get('user-agent')).toBe(OPENCODE_USER_AGENT);
  });

  it('keeps a session id the caller already set', () => {
    const out = withOpenCodeGoInit(gatewayUrl, {
      headers: { [OPENCODE_SESSION_HEADER]: 'caller-session' },
    });
    expect(new Headers(out.headers).get(OPENCODE_SESSION_HEADER)).toBe('caller-session');
  });

  it('returns the same init object for non-gateway targets', () => {
    const init = { headers: { Authorization: 'Bearer k' } };
    expect(withOpenCodeGoInit('https://api.openai.com/v1/chat/completions', init)).toBe(init);
  });
});
