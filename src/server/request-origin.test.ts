// End-to-end tests of the request policy on the whole server: raw HTTP requests and WebSocket
// upgrades with foreign, look-alike and allowed Host and Origin headers, sent over a plain
// socket so nothing rewrites them (ADR 071).
import { afterAll, beforeAll, beforeEach, describe, expect, test } from 'bun:test';
import net from 'node:net';
import { corsFor, RouteHarness } from '../test-support/route-harness';

const h = new RouteHarness();
beforeAll(() => h.start());
afterAll(() => h.stop());
beforeEach(() => h.reset());

interface RawReply {
  status: number;
  head: string;
  body: string;
  /** Whether the server closed the connection. */
  closed: boolean;
}

/** Sends one request byte for byte; resolves when the server closes, or once `until` arrives. */
function raw(
  requestLine: string,
  headers: Record<string, string>,
  { body = '', until = '' } = {},
): Promise<RawReply> {
  const { port } = new URL(h.live.base);
  return new Promise((resolve, reject) => {
    const socket = net.connect(Number(port), '127.0.0.1');
    let text = '';
    const finish = (closed: boolean) => {
      socket.destroy();
      const [head, ...rest] = text.split('\r\n\r\n');
      resolve({
        status: Number(head.split(' ')[1] ?? 0),
        head: head.toLowerCase(),
        body: rest.join('\r\n\r\n'),
        closed,
      });
    };
    socket.on('data', (chunk) => {
      text += chunk.toString('latin1');
      if (until && text.includes(until)) finish(false);
    });
    socket.on('close', () => finish(true));
    socket.on('error', reject);
    const lines = Object.entries(headers).map(([k, v]) => `${k}: ${v}`);
    socket.write([`${requestLine} HTTP/1.1`, ...lines, '', body].join('\r\n'));
  });
}

function send(method: string, path: string, headers: Record<string, string>, body = '') {
  const length = { 'Content-Length': String(Buffer.byteLength(body)) };
  const all = { Host: 'localhost', Connection: 'close', ...length, ...headers };
  return raw(`${method} ${path}`, all, { body });
}

function upgrade(path: string, headers: Record<string, string>) {
  const all = {
    Host: 'localhost',
    Connection: 'Upgrade',
    Upgrade: 'websocket',
    'Sec-WebSocket-Version': '13',
    'Sec-WebSocket-Key': 'dGhlIHNhbXBsZSBub25jZQ==',
    ...headers,
  };
  return raw(`GET ${path}`, all, { until: '101 Switching Protocols' });
}

const JSON_TYPE = { 'Content-Type': 'application/json' };
const PREFLIGHT = {
  'Access-Control-Request-Method': 'POST',
  'Access-Control-Request-Headers': 'content-type',
};

/** The headers of a request that must be refused, whatever it asks for. */
const REFUSED: [string, Record<string, string>][] = [
  ['a foreign origin', { Origin: 'https://evil.example' }],
  ['the null origin', { Origin: 'null' }],
  ['a localhost look-alike', { Origin: 'http://localhost.evil.example' }],
  ['a loopback address look-alike', { Origin: 'http://127.0.0.1.evil.example' }],
  ['a suffix look-alike', { Origin: 'http://evil-localhost' }],
  ['userinfo in the origin', { Origin: 'http://localhost@evil.example' }],
  ['a foreign host', { Host: 'evil.example:2346' }],
  ['a rebound page', { Host: 'evil.example', Origin: 'http://evil.example' }],
  ['a malformed host', { Host: 'local host' }],
];

describe.each(REFUSED)('%s', (_name, headers) => {
  test('reaches no route: 403 with no CORS headers', async () => {
    h.running('s');
    const replies = [
      await send('GET', '/api/sessions', headers),
      await send('GET', '/', headers),
      await send('POST', '/api/sessions', { ...JSON_TYPE, ...headers }, '{"id":"evil"}'),
      await send('OPTIONS', '/s/s/execute', { ...PREFLIGHT, ...headers }),
      await send('POST', '/s/s/execute', { ...JSON_TYPE, ...headers }, '{"cmd":"id","args":[]}'),
      await send('POST', '/api/server/stop', headers),
    ];
    for (const reply of replies) {
      expect(reply.status).toBe(403);
      expect(reply.head).not.toContain('access-control');
      expect(reply.body).toContain('Forbidden');
    }
    expect(h.store.list().map((s) => s.id)).toEqual(['s']);
    expect(h.stops).toBe(0);
  });

  test('gets no WebSocket: 403, then the socket closes', async () => {
    const session = h.running('s');
    for (const path of ['/ws/s/pty', '/ws/s/events', '/elsewhere']) {
      const reply = await upgrade(path, headers);
      expect(reply.status).toBe(403);
      expect(reply.closed).toBe(true);
      expect(reply.head).not.toContain('access-control');
    }
    expect([session.clients.size, session.subscribers.size]).toEqual([0, 0]);
  });
});

/** The headers of a request that must be served with the default config. */
const ALLOWED: [string, Record<string, string>][] = [
  ['no origin', {}],
  ['another localhost port', { Origin: 'http://localhost:3000' }],
  ['a loopback address origin', { Origin: 'http://127.0.0.1:5173' }],
  ['an IPv6 loopback', { Host: '[::1]:2346', Origin: 'http://[::1]:3000' }],
  ['a LAN address', { Host: '192.168.1.20:2346', Origin: 'http://192.168.1.20:2346' }],
  ['a LAN IPv6 address', { Host: '[fd00::5]:2346', Origin: 'http://[fd00::5]:2346' }],
  ['upper case', { Host: 'LOCALHOST', Origin: 'http://LOCALHOST:3000' }],
];

describe.each(ALLOWED)('%s', (_name, headers) => {
  test('uses the API, echoed back in CORS when it sent an Origin', async () => {
    h.running('s');
    const list = await send('GET', '/api/sessions', headers);
    expect(list.status).toBe(200);
    expect(list.head).toContain('vary: origin');
    if (headers.Origin) {
      const allow = `access-control-allow-origin: ${headers.Origin.toLowerCase()}`;
      expect(list.head).toContain(allow);
    } else {
      expect(list.head).not.toContain('access-control');
    }
    expect((await send('OPTIONS', '/s/s/execute', { ...PREFLIGHT, ...headers })).status).toBe(204);
    const body = JSON.stringify({ cmd: process.execPath, args: ['--version'] });
    const run = await send('POST', '/s/s/execute', { ...JSON_TYPE, ...headers }, body);
    expect(run.status).toBe(200);
    expect(run.body).toContain('{"exit":0}');
  });

  test('opens both WebSockets', async () => {
    h.running('s');
    expect((await upgrade('/ws/s/pty', headers)).status).toBe(101);
    expect((await upgrade('/ws/s/events', headers)).status).toBe(101);
  });
});

describe('allowedOrigins', () => {
  const Origin = 'https://app.example.com';

  test('an added origin works without a restart, and "*" does not', async () => {
    h.writeConfig({ allowedOrigins: ['*'] });
    expect((await send('GET', '/api/sessions', { Origin })).status).toBe(403);
    h.writeConfig({ allowedOrigins: [Origin] });
    const reply = await h.call('GET', '/api/server/status', { headers: { Origin } });
    expect(reply.status).toBe(200);
    expect(reply.headers).toMatchObject(corsFor(Origin));
    h.running('s');
    expect((await upgrade('/ws/s/pty', { Origin })).status).toBe(101);
    expect((await send('GET', '/api/sessions', { Origin: 'https://b.example' })).status).toBe(403);
  });

  test('its host is accepted as Host, as a proxy passes it on', async () => {
    const proxied = { Host: 'app.example.com', Origin };
    expect((await send('GET', '/api/sessions', proxied)).status).toBe(403);
    h.writeConfig({ allowedOrigins: [Origin] });
    expect((await send('GET', '/api/sessions', proxied)).status).toBe(200);
  });

  test('is not sent to the client', async () => {
    h.writeConfig({ allowedOrigins: [Origin] });
    expect((await h.call('GET', '/api/config')).body).not.toContain('app.example.com');
  });
});

describe('browser details', () => {
  test('a link from another site opens a page; an image from one creates no session', async () => {
    const site = { 'Sec-Fetch-Site': 'cross-site' };
    const image = await send('GET', '/', { ...site, 'Sec-Fetch-Mode': 'no-cors' });
    expect([image.status, h.store.size]).toEqual([403, 0]);
    const link = await send('GET', '/', { ...site, 'Sec-Fetch-Mode': 'navigate' });
    expect([link.status, h.store.size]).toEqual([302, 1]);
  });

  test('the private-network preflight is granted to an allowed origin that asks', async () => {
    const ask = { ...PREFLIGHT, 'Access-Control-Request-Private-Network': 'true' };
    const granted = 'access-control-allow-private-network: true';
    const Origin = 'http://localhost:3000';
    expect((await send('OPTIONS', '/api/sessions', { ...ask, Origin })).head).toContain(granted);
    for (const headers of [{ ...PREFLIGHT, Origin }, ask]) {
      expect((await send('OPTIONS', '/api/sessions', headers)).head).not.toContain(granted);
    }
  });

  test('an upgrade whose path does not parse is closed and the server lives on', async () => {
    expect((await upgrade('//[', {})).closed).toBe(true);
    expect((await send('GET', '/api/server/status', {})).status).toBe(200);
  });
});
