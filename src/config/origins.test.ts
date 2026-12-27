// Table tests for reading Host headers and origins: normalisation, and the malformed and
// look-alike values that must not parse as something else (ADR 071).
import { describe, expect, test } from 'bun:test';
import { effectivePort, parseAllowedOrigins, parseHost, parseOrigin } from './origins';

describe('parseHost', () => {
  test.each<[string, string, string]>([
    ['localhost', 'localhost', ''],
    ['localhost:2346', 'localhost', '2346'],
    ['LOCALHOST:2346', 'localhost', '2346'],
    ['localhost.:2346', 'localhost', '2346'],
    ['127.0.0.1:80', '127.0.0.1', '80'],
    ['127.1', '127.0.0.1', ''],
    ['0x7f.1', '127.0.0.1', ''],
    ['127.0.0.1.', '127.0.0.1', ''],
    ['[::1]:2346', '[::1]', '2346'],
    ['[0:0:0:0:0:0:0:1]', '[::1]', ''],
    ['[FE80::1]', '[fe80::1]', ''],
    ['my_box:0080', 'my_box', '80'],
    ['bücher.example', 'xn--bcher-kva.example', ''],
    ['127.0.0.1.evil.example', '127.0.0.1.evil.example', ''],
  ])('%p is %p port %p', (value, hostname, port) => {
    expect(parseHost(value)).toEqual({ hostname, port });
  });

  test.each([
    '',
    '.',
    ':2346',
    'localhost:',
    'localhost:x',
    'localhost:65536',
    'localhost:123456',
    'bad host',
    'evil.example, localhost',
    'user@localhost',
    'localhost@evil.example',
    'localhost/x',
    'localhost?x',
    'localhost#x',
    'localhost\\x',
    '%6cocalhost',
    '*',
    '*.example.com',
    '::1',
    '[::1',
    '[::1]x',
    '[:::]',
    '1.2.3.999',
    'localhost\n',
  ])('%p is refused', (value) => {
    expect(parseHost(value)).toBeNull();
  });
});

describe('parseOrigin', () => {
  test.each<[string, string]>([
    ['https://app.example.com', 'https://app.example.com'],
    ['HTTPS://App.Example.COM', 'https://app.example.com'],
    ['https://app.example.com:443', 'https://app.example.com'],
    ['http://app.example.com:80', 'http://app.example.com'],
    ['http://app.example.com:443', 'http://app.example.com:443'],
    ['http://[::1]:3000', 'http://[::1]:3000'],
    ['app-shell://localhost', 'app-shell://localhost'],
    ['app-shell://localhost:80', 'app-shell://localhost:80'],
  ])('%p is %p', (value, origin) => {
    expect(parseOrigin(value)?.origin).toBe(origin);
  });

  test.each([
    '',
    'null',
    '*',
    'app.example.com',
    'app.example.com:80',
    '//app.example.com',
    'https://',
    'https:///x',
    'https://app.example.com/',
    'https://app.example.com/path',
    'https://*.example.com',
    'https://localhost@evil.example',
    'https://localhost:80@evil.example',
    'https://a.example https://b.example',
    'file://',
  ])('%p is refused', (value) => {
    expect(parseOrigin(value)).toBeNull();
  });

  test('gives the scheme, host and port apart', () => {
    expect(parseOrigin('HTTPS://A.example:8443')).toEqual({
      scheme: 'https',
      hostname: 'a.example',
      port: '8443',
      origin: 'https://a.example:8443',
    });
  });
});

test('effectivePort drops only the default port of the scheme', () => {
  expect(effectivePort('https', '443')).toBe('');
  expect(effectivePort('http', '443')).toBe('443');
  expect(effectivePort('app-shell', '80')).toBe('80');
  expect(effectivePort('http', '')).toBe('');
});

test('parseAllowedOrigins normalises, drops invalid entries and repeats', () => {
  expect(
    parseAllowedOrigins([
      'https://App.example.com',
      'https://app.example.com:443',
      '*',
      'null',
      'https://app.example.com/',
      { origin: 'x' },
      'http://b.example:81',
    ]),
  ).toEqual(['https://app.example.com', 'http://b.example:81']);
});
