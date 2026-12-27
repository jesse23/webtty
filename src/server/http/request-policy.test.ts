// Table tests for the request policy: which Host, Origin and Sec-Fetch headers may reach
// webtty, the look-alikes that may not, and when the config is read (ADR 071).
import { describe, expect, test } from 'bun:test';
import type http from 'node:http';
import { checkRequest, isLoopback, type PolicySettings, REFUSED } from './request-policy';

const DEFAULTS: PolicySettings = { host: '127.0.0.1', allowedOrigins: [] };
const LISTED: PolicySettings = {
  host: 'box.internal',
  allowedOrigins: ['https://app.example.com', 'http://panel.example:8080'],
};
const LOCAL = 'localhost:2346';

/** The outcome in one word: `ok`, or the name of the reason in {@link REFUSED}. */
function outcome(headers: http.IncomingHttpHeaders, settings = DEFAULTS): string {
  const verdict = checkRequest(headers, () => settings);
  if (verdict.allowed) return 'ok';
  return Object.entries(REFUSED).find(([, text]) => text === verdict.reason)?.[0] ?? 'unknown';
}

test.each<[string, boolean]>([
  ['localhost', true],
  ['app.localhost', true],
  ['a.b.localhost', true],
  ['127.0.0.1', true],
  ['127.200.3.4', true],
  ['[::1]', true],
  ['notlocalhost', false],
  ['localhost.evil.example', false],
  ['127.0.0.1.evil.example', false],
  ['128.0.0.1', false],
  ['0.0.0.0', false],
  ['[::2]', false],
])('isLoopback(%p) is %p', (hostname, expected) => {
  expect(isLoopback(hostname)).toBe(expected);
});

describe('Host, with no Origin', () => {
  test.each<[string | undefined, string]>([
    ['localhost:2346', 'ok'],
    ['LocalHost:2346', 'ok'],
    ['localhost.:2346', 'ok'],
    ['app.localhost:2346', 'ok'],
    ['127.0.0.1:2346', 'ok'],
    ['127.0.0.2', 'ok'],
    ['[::1]:2346', 'ok'],
    ['192.168.1.20:2346', 'ok'],
    ['0.0.0.0:2346', 'ok'],
    ['[fe80::1]:2346', 'ok'],
    ['evil.example', 'HOST'],
    ['evil.example:2346', 'HOST'],
    ['localhost.evil.example:2346', 'HOST'],
    ['127.0.0.1.evil.example:2346', 'HOST'],
    ['evil-localhost:2346', 'HOST'],
    ['localhost@evil.example', 'HOST'],
    ['evil.example@localhost', 'HOST'],
    ['bad host:x', 'HOST'],
    ['', 'HOST'],
    [undefined, 'HOST'],
  ])('%p: %s', (host, expected) => {
    expect(outcome({ host })).toBe(expected);
  });

  test.each<[string, string]>([
    ['box.internal:2346', 'ok'],
    ['BOX.internal', 'ok'],
    ['app.example.com', 'ok'],
    ['app.example.com:9999', 'ok'],
    ['panel.example', 'ok'],
    ['x.app.example.com', 'HOST'],
    ['example.com', 'HOST'],
  ])('with a configured host and origins, %p: %s', (host, expected) => {
    expect(outcome({ host }, LISTED)).toBe(expected);
  });
});

describe('Origin, on a local Host', () => {
  test.each<[string, string]>([
    ['http://localhost:2346', 'ok'],
    ['http://localhost:3000', 'ok'],
    ['https://localhost', 'ok'],
    ['HTTP://LOCALHOST:3000', 'ok'],
    ['http://localhost.:3000', 'ok'],
    ['http://app.localhost:3000', 'ok'],
    ['http://127.0.0.1:5173', 'ok'],
    ['http://127.8.8.8', 'ok'],
    ['http://[::1]:3000', 'ok'],
    ['app-shell://localhost', 'ok'],
    ['http://evil.example', 'ORIGIN'],
    ['https://evil.example:2346', 'ORIGIN'],
    ['http://localhost.evil.example', 'ORIGIN'],
    ['http://localhost.evil.example.', 'ORIGIN'],
    ['http://127.0.0.1.evil.example', 'ORIGIN'],
    ['http://evil-localhost', 'ORIGIN'],
    ['http://evil-localhost:2346', 'ORIGIN'],
    ['http://localhost@evil.example', 'ORIGIN'],
    ['http://localhost:2346@evil.example', 'ORIGIN'],
    ['http://evil.example#localhost', 'ORIGIN'],
    ['http://evil.example/localhost', 'ORIGIN'],
    ['http://evil.example\\.localhost', 'ORIGIN'],
    ['http://192.168.1.20:2346', 'ORIGIN'],
    ['http://0.0.0.0:2346', 'ORIGIN'],
    ['null', 'ORIGIN'],
    ['*', 'ORIGIN'],
    ['', 'ORIGIN'],
    ['localhost', 'ORIGIN'],
    ['http://localhost http://evil.example', 'ORIGIN'],
  ])('%p: %s', (origin, expected) => {
    expect(outcome({ host: LOCAL, origin })).toBe(expected);
  });

  test.each<[string, string]>([
    ['https://app.example.com', 'ok'],
    ['https://app.example.com:443', 'ok'],
    ['http://app.example.com', 'ORIGIN'],
    ['https://app.example.com:8443', 'ORIGIN'],
    ['https://x.app.example.com', 'ORIGIN'],
    ['http://panel.example:8080', 'ok'],
    ['http://panel.example', 'ORIGIN'],
    ['null', 'ORIGIN'],
  ])('with allowedOrigins, %p: %s', (origin, expected) => {
    expect(outcome({ host: LOCAL, origin }, LISTED)).toBe(expected);
  });

  test('a "*" that got into the settings allows nothing', () => {
    const settings = { host: '127.0.0.1', allowedOrigins: ['*'] };
    for (const origin of ['http://evil.example', '*', 'null']) {
      expect(outcome({ host: LOCAL, origin }, settings)).toBe('ORIGIN');
    }
    expect(outcome({ host: 'evil.example' }, settings)).toBe('HOST');
  });
});

describe('Origin equal to the Host', () => {
  test.each<[string, string, string]>([
    ['192.168.1.20:2346', 'http://192.168.1.20:2346', 'ok'],
    ['[fe80::1]:2346', 'http://[FE80::1]:2346', 'ok'],
    ['192.168.1.20', 'https://192.168.1.20', 'ok'],
    ['192.168.1.20:443', 'https://192.168.1.20', 'ok'],
    ['192.168.1.20:2346', 'http://192.168.1.20:3000', 'ORIGIN'],
    ['192.168.1.20:2346', 'http://192.168.1.21:2346', 'ORIGIN'],
    // Behind a TLS proxy on the configured name.
    ['box.internal', 'https://box.internal', 'ok'],
    ['box.internal:8443', 'https://box.internal:8443', 'ok'],
    ['box.internal', 'https://box.internal:8443', 'ORIGIN'],
    // DNS rebinding: the page's own name, now pointing at this machine.
    ['evil.example:2346', 'http://evil.example:2346', 'HOST'],
    ['evil.example', 'http://localhost:3000', 'HOST'],
  ])('Host %p, Origin %p: %s', (host, origin, expected) => {
    expect(outcome({ host, origin }, LISTED)).toBe(expected);
  });
});

describe('Sec-Fetch headers with no Origin', () => {
  test.each<[string | undefined, string | undefined, string]>([
    ['cross-site', 'navigate', 'ok'],
    ['cross-site', 'no-cors', 'CROSS_SITE'],
    ['cross-site', 'cors', 'CROSS_SITE'],
    ['cross-site', undefined, 'CROSS_SITE'],
    ['same-site', 'no-cors', 'ok'],
    ['same-origin', 'cors', 'ok'],
    ['none', 'navigate', 'ok'],
    [undefined, undefined, 'ok'],
  ])('site %p, mode %p: %s', (site, mode, expected) => {
    const headers = { host: LOCAL, 'sec-fetch-site': site, 'sec-fetch-mode': mode };
    expect(outcome(headers)).toBe(expected);
  });

  test('a cross-site request from an allowed origin is judged by its Origin', () => {
    const origin = 'https://app.example.com';
    expect(outcome({ host: LOCAL, origin, 'sec-fetch-site': 'cross-site' }, LISTED)).toBe('ok');
  });
});

describe('the verdict and the config', () => {
  test('carries the Origin exactly as sent, or null', () => {
    const origin = 'HTTP://LocalHost:3000';
    expect(checkRequest({ host: LOCAL, origin }, () => DEFAULTS)).toEqual({
      allowed: true,
      origin,
    });
    expect(checkRequest({ host: LOCAL }, () => DEFAULTS)).toEqual({ allowed: true, origin: null });
  });

  test.each<[http.IncomingHttpHeaders, number]>([
    [{ host: LOCAL }, 0],
    [{ host: LOCAL, origin: 'http://localhost:3000' }, 0],
    [{ host: '192.168.1.20', origin: 'http://192.168.1.20' }, 0],
    [{ host: LOCAL, origin: 'https://app.example.com' }, 1],
    [{ host: 'app.example.com', origin: 'https://evil.example' }, 1],
  ])('%p reads the config %p times', (headers, expected) => {
    let reads = 0;
    checkRequest(headers, () => {
      reads++;
      return LISTED;
    });
    expect(reads).toBe(expected);
  });
});
