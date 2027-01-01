// Which Host, Origin and Sec-Fetch headers may reach webtty, and the look-alikes that may not
// (ADR 071): the same requests go to webtty 2 and the native server, and both have to decide as
// the table says. How hosts and origins are read is tested in origins_tests.blood.
import { afterAll, beforeAll, describe, expect, setDefaultTimeout, test } from 'bun:test';
import fs from 'node:fs';
import path from 'node:path';
import { type Running, raw, ready, startBoth } from './servers';

setDefaultTimeout(30000);

type Outcome = 'ok' | 'HOST' | 'ORIGIN' | 'CROSS_SITE';
type Row = [headers: string[], expected: Outcome, native?: string];

const LISTED = JSON.stringify({
  host: 'box.internal',
  allowedOrigins: ['https://app.example.com', 'http://panel.example:8080'],
});
const LOCAL = 'Host: localhost:2346';

const host = (value: string, expected: Outcome): Row => [[`Host: ${value}`], expected];
/** webtty 2 refuses it by its policy; the HTTP parser of the native server already does. */
const malformed = (value: string): Row => [[`Host: ${value}`], 'HOST', '400 '];
const origin = (value: string, expected: Outcome): Row => [[LOCAL, `Origin: ${value}`], expected];
const both = (h: string, o: string, expected: Outcome): Row => [
  [`Host: ${h}`, `Origin: ${o}`],
  expected,
];
const site = (from: string, mode: string, expected: Outcome): Row => [
  [LOCAL, `Sec-Fetch-Site: ${from}`, ...(mode ? [`Sec-Fetch-Mode: ${mode}`] : [])],
  expected,
];

const TABLES: [name: string, config: string, rows: Row[]][] = [
  [
    'Host, with no Origin',
    '{}',
    [
      host('localhost:2346', 'ok'),
      host('LocalHost:2346', 'ok'),
      host('localhost.:2346', 'ok'),
      host('app.localhost:2346', 'ok'),
      host('127.0.0.1:2346', 'ok'),
      host('127.0.0.2', 'ok'),
      host('[::1]:2346', 'ok'),
      host('192.168.1.20:2346', 'ok'),
      host('0.0.0.0:2346', 'ok'),
      host('[fe80::1]:2346', 'ok'),
      host('evil.example', 'HOST'),
      host('evil.example:2346', 'HOST'),
      host('localhost.evil.example:2346', 'HOST'),
      host('127.0.0.1.evil.example:2346', 'HOST'),
      host('evil-localhost:2346', 'HOST'),
      malformed('localhost@evil.example'),
      malformed('evil.example@localhost'),
      malformed('bad host:x'),
      malformed(''),
    ],
  ],
  [
    'Host, with a configured host and origins',
    LISTED,
    [
      host('box.internal:2346', 'ok'),
      host('BOX.internal', 'ok'),
      host('app.example.com', 'ok'),
      host('app.example.com:9999', 'ok'),
      host('panel.example', 'ok'),
      host('x.app.example.com', 'HOST'),
      host('example.com', 'HOST'),
    ],
  ],
  [
    'Origin, on a local Host',
    '{}',
    [
      origin('http://localhost:2346', 'ok'),
      origin('http://localhost:3000', 'ok'),
      origin('https://localhost', 'ok'),
      origin('HTTP://LOCALHOST:3000', 'ok'),
      origin('http://localhost.:3000', 'ok'),
      origin('http://app.localhost:3000', 'ok'),
      origin('http://127.0.0.1:5173', 'ok'),
      origin('http://127.8.8.8', 'ok'),
      origin('http://[::1]:3000', 'ok'),
      origin('app-shell://localhost', 'ok'),
      origin('http://evil.example', 'ORIGIN'),
      origin('https://evil.example:2346', 'ORIGIN'),
      origin('http://localhost.evil.example', 'ORIGIN'),
      origin('http://localhost.evil.example.', 'ORIGIN'),
      origin('http://127.0.0.1.evil.example', 'ORIGIN'),
      origin('http://evil-localhost', 'ORIGIN'),
      origin('http://evil-localhost:2346', 'ORIGIN'),
      origin('http://localhost@evil.example', 'ORIGIN'),
      origin('http://localhost:2346@evil.example', 'ORIGIN'),
      origin('http://evil.example#localhost', 'ORIGIN'),
      origin('http://evil.example/localhost', 'ORIGIN'),
      origin('http://evil.example\\.localhost', 'ORIGIN'),
      origin('http://192.168.1.20:2346', 'ORIGIN'),
      origin('http://0.0.0.0:2346', 'ORIGIN'),
      origin('null', 'ORIGIN'),
      origin('*', 'ORIGIN'),
      origin('', 'ORIGIN'),
      origin('localhost', 'ORIGIN'),
      origin('http://localhost http://evil.example', 'ORIGIN'),
    ],
  ],
  [
    'Origin, with allowedOrigins',
    LISTED,
    [
      origin('https://app.example.com', 'ok'),
      origin('https://app.example.com:443', 'ok'),
      origin('http://app.example.com', 'ORIGIN'),
      origin('https://app.example.com:8443', 'ORIGIN'),
      origin('https://x.app.example.com', 'ORIGIN'),
      origin('http://panel.example:8080', 'ok'),
      origin('http://panel.example', 'ORIGIN'),
      origin('null', 'ORIGIN'),
      // Judged by its Origin, whatever else the browser says
      [[LOCAL, 'Origin: https://app.example.com', 'Sec-Fetch-Site: cross-site'], 'ok'],
    ],
  ],
  [
    'a "*" in allowedOrigins allows nothing',
    '{"allowedOrigins":["*"]}',
    [
      origin('http://evil.example', 'ORIGIN'),
      origin('*', 'ORIGIN'),
      origin('null', 'ORIGIN'),
      host('evil.example', 'HOST'),
    ],
  ],
  [
    'Origin equal to the Host',
    LISTED,
    [
      both('192.168.1.20:2346', 'http://192.168.1.20:2346', 'ok'),
      both('[fe80::1]:2346', 'http://[FE80::1]:2346', 'ok'),
      both('192.168.1.20', 'https://192.168.1.20', 'ok'),
      both('192.168.1.20:443', 'https://192.168.1.20', 'ok'),
      both('192.168.1.20:2346', 'http://192.168.1.20:3000', 'ORIGIN'),
      both('192.168.1.20:2346', 'http://192.168.1.21:2346', 'ORIGIN'),
      // Behind a TLS proxy on the configured name
      both('box.internal', 'https://box.internal', 'ok'),
      both('box.internal:8443', 'https://box.internal:8443', 'ok'),
      both('box.internal', 'https://box.internal:8443', 'ORIGIN'),
      // DNS rebinding: the page's own name, now pointing at this machine
      both('evil.example:2346', 'http://evil.example:2346', 'HOST'),
      both('evil.example', 'http://localhost:3000', 'HOST'),
    ],
  ],
  [
    'Sec-Fetch headers with no Origin',
    '{}',
    [
      site('cross-site', 'navigate', 'ok'),
      site('cross-site', 'no-cors', 'CROSS_SITE'),
      site('cross-site', 'cors', 'CROSS_SITE'),
      site('cross-site', '', 'CROSS_SITE'),
      site('same-site', 'no-cors', 'ok'),
      site('same-origin', 'cors', 'ok'),
      site('none', 'navigate', 'ok'),
    ],
  ],
  [
    'a config that cannot be read opens nothing, and local use goes on',
    '{"allowedOrigins":["https://app.example.com"],',
    [
      host('localhost:2346', 'ok'),
      origin('http://localhost:3000', 'ok'),
      both('192.168.1.20', 'http://192.168.1.20', 'ok'),
      origin('https://app.example.com', 'ORIGIN'),
      host('app.example.com', 'HOST'),
    ],
  ],
];

const REASONS: [part: string, Outcome][] = [
  ['unknown Host', 'HOST'],
  ['unknown Origin', 'ORIGIN'],
  ['cross-site', 'CROSS_SITE'],
];

async function decide(s: Running, target: string, headers: string[]): Promise<string> {
  const upgrade = target.startsWith('/ws/')
    ? [
        'Connection: Upgrade',
        'Upgrade: websocket',
        'Sec-WebSocket-Version: 13',
        'Sec-WebSocket-Key: dGhlIHNhbXBsZSBub25jZQ==',
      ]
    : [];
  const request = [`GET ${target} HTTP/1.1`, ...headers, ...upgrade, '', ''].join('\r\n');
  const { status, body } = await raw(s.port, [request], 10000);
  if (status === 200 || status === 101) return 'ok';
  const reason = REASONS.find(([part]) => body.includes(part))?.[1];
  return status === 403 && reason ? reason : `${status} ${body}`;
}

describe.skipIf(!ready)('the request policy', () => {
  let servers: Running[] = [];
  beforeAll(async () => {
    servers = await startBoth('{}');
  });
  afterAll(() => Promise.all(servers.map((s) => s.stop())));

  for (const [name, config, rows] of TABLES) {
    test(name, async () => {
      for (const s of servers)
        fs.writeFileSync(path.join(s.home, '.config/webtty/config.json'), config);
      for (const s of servers) {
        const want = rows.map(([headers, expected, native]) => [
          headers,
          (s.name === 'native' && native) || expected,
        ]);
        for (const target of ['/api/server/status', '/ws/none/pty']) {
          const got = await Promise.all(
            rows.map(async ([headers]) => [headers, await decide(s, target, headers)]),
          );
          expect([s.name, target, got]).toEqual([s.name, target, want]);
        }
      }
    });
  }

  test('a refused request reaches no route and gets no CORS headers', async () => {
    for (const s of servers) {
      fs.writeFileSync(path.join(s.home, '.config/webtty/config.json'), '{}');
      const post = (target: string, body: string, ...headers: string[]) =>
        raw(s.port, [
          [
            `${target} HTTP/1.1`,
            LOCAL,
            'Content-Type: application/json',
            `Content-Length: ${body.length}`,
            ...headers,
            '',
            body,
          ].join('\r\n'),
        ]);
      expect((await post('POST /api/sessions', '{"id":"kept"}')).status).toBe(201);
      for (const [target, body] of [
        ['POST /api/sessions', '{"id":"evil"}'],
        ['PATCH /api/sessions/kept', '{"id":"evil"}'],
        ['DELETE /api/sessions/kept', ''],
        ['OPTIONS /s/kept/execute', ''],
        ['POST /s/kept/execute', '{"cmd":"id","args":[]}'],
        ['POST /s/kept/publish', '{}'],
        ['POST /api/server/stop', ''],
      ]) {
        const reply = await post(target, body, 'Origin: https://evil.example');
        const cors = Object.keys(reply.headers).filter((h) => h.startsWith('access-control'));
        expect([s.name, target, reply.status, cors]).toEqual([s.name, target, 403, []]);
      }
      const list = (await (await fetch(`${s.base}/api/sessions`)).json()) as { id: string }[];
      expect(list.map((session) => session.id)).toEqual(['kept']);
    }
  });
});
