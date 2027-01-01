// The native server answers HTTP requests as the one of webtty 2 does: the same raw requests go
// to both, and status, headers and body have to be equal (contract test, ADR 080). Each has a
// page and a version of its own, so for those it counts that the right ones are sent.
import { afterAll, beforeAll, describe, expect, setDefaultTimeout, test } from 'bun:test';
import fs from 'node:fs';
import net from 'node:net';
import path from 'node:path';
import {
  DIST,
  type Reply,
  type Running,
  raw,
  ready,
  sleep,
  startBoth,
  until,
  VERSION,
} from './servers';

setDefaultTimeout(30000);

/** The headers a client or a browser acts on. Framing and dates are left to each server. */
const COMPARED = [
  'content-type',
  'location',
  'vary',
  'access-control-allow-origin',
  'access-control-allow-methods',
  'access-control-allow-headers',
  'access-control-allow-private-network',
  'x-sessions-remaining',
  'cache-control',
  'content-encoding',
  'etag',
  'last-modified',
];

/** The engine, which has another name in each; `WASM` stands for it in a target. */
const WASM = { node: 'ghostty-vt-small.wasm', native: 'blood-vt.wasm' };

/** The name of the file of its page that a server answered with, or else the body itself. */
function fileOrBody(body: string, { name }: Running): string {
  const files = ['client.html', 'client.css', 'client-browser.js', 'THIRD_PARTY_LICENSES'];
  const sent = [...files, WASM[name]].find(
    (file) => fs.readFileSync(path.join(DIST[name], file), 'utf8') === body,
  );
  return sent ? `the file ${sent.replace(WASM[name], 'WASM')}` : body;
}

function comparable(r: Reply, server: Running) {
  const body = fileOrBody(r.body, server)
    .replaceAll(server.home, '~')
    .replace(`"version":"${VERSION[server.name]}"`, '"version":"its own"')
    .replace(/"createdAt":\d+/g, '"createdAt":0')
    .replace(/"pid":\d+/g, '"pid":1')
    .replace(/"id":"[0-9a-f]{8}"/g, '"id":"random"');
  const headers = Object.fromEntries(
    COMPARED.filter((h) => h in r.headers).map((h) => [h, r.headers[h]]),
  );
  return { status: r.status, headers, body, dropped: r.status === 0 && r.closed };
}

type Case = [name: string, method: string, target: string, headers?: string[], body?: string];

const JSON_TYPE = 'Content-Type: application/json';
const LOCAL = 'Origin: http://localhost:9';
const SAFE = 'https://app.example.com';

const CASES: Case[] = [
  // Order matters: these share one pair of servers.
  ['empty list', 'GET', '/api/sessions'],
  ['status', 'GET', '/api/server/status'],
  ['config', 'GET', '/api/config'],
  ['config with a query', 'GET', '/api/config?x=1'],
  ['config, wrong method', 'POST', '/api/config'],
  ['root creates main', 'GET', '/'],
  ['index.html', 'GET', '/index.html'],
  ['root, wrong method', 'POST', '/'],
  ['page', 'GET', '/s/main'],
  ['page, encoded id', 'GET', '/s/m%61in'],
  ['page, unknown', 'GET', '/s/none'],
  ['page, trailing slash', 'GET', '/s/main/'],
  ['page through dots', 'GET', '/x/../s/./main'],
  ['page through encoded dots', 'GET', '/x/%2E%2e/s/main'],
  ['page, double slash host', 'GET', '//other/s/main'],
  ['page, absolute target', 'GET', 'http://127.0.0.1/s/main'],
  ['list', 'GET', '/api/sessions'],
  ['session', 'GET', '/api/sessions/main'],
  ['session, unknown', 'GET', '/api/sessions/none'],
  ['session, other method', 'PUT', '/api/sessions/main'],
  ['session, deeper', 'GET', '/api/sessions/main/x'],
  ['session, empty', 'GET', '/api/sessions/'],
  ['session, id that is no text', 'GET', '/api/sessions/%E0%A4'],
  ['rename, id that is no text', 'PATCH', '/api/sessions/%E0%A4', [], '{"id":"x"}'],
  ['delete, id that is no text', 'DELETE', '/api/sessions/%E0%A4'],
  ['page, id that is no text', 'GET', '/s/%E0%A4'],
  ['publish, id that is no text', 'POST', '/s/%E0%A4/publish', [JSON_TYPE], '{}'],
  ['execute, id that is no text', 'POST', '/s/%E0%A4/execute', [JSON_TYPE], '{}'],
  ['list, other method', 'PUT', '/api/sessions'],
  ['list, deleted', 'DELETE', '/api/sessions'],
  ['stop, wrong method', 'GET', '/api/server/stop'],
  ['status, wrong method', 'POST', '/api/server/status'],
  ['page, wrong method', 'POST', '/s/main'],
  ['pid, wrong method', 'POST', '/p/1'],
  ['the page by its file name', 'GET', '/client.html'],
  ['api, nothing', 'GET', '/api'],
  ['create', 'POST', '/api/sessions', [JSON_TYPE], '{"id":"a"}'],
  ['create without a type', 'POST', '/api/sessions', [], '{"id":"b"}'],
  ['create, no body', 'POST', '/api/sessions'],
  ['create, null id', 'POST', '/api/sessions', [], '{"id":null,"baseDir":null}'],
  ['create, twice', 'POST', '/api/sessions', [], '{"id":"a"}'],
  ['create, bad id', 'POST', '/api/sessions', [], '{"id":"A b\\"é"}'],
  ['create, long id', 'POST', '/api/sessions', [], `{"id":"${'x'.repeat(65)}"}`],
  ['create, number id', 'POST', '/api/sessions', [], '{"id":[1,2]}'.replace('[1,2]', '"n.1"')],
  ['create, invalid JSON', 'POST', '/api/sessions', [], '{"id":'],
  ['create, null', 'POST', '/api/sessions', [], 'null'],
  ['create, a list', 'POST', '/api/sessions', [], '[]'],
  ['create, relative dir', 'POST', '/api/sessions', [], '{"id":"d1","baseDir":"tmp"}'],
  ['create, missing dir', 'POST', '/api/sessions', [], '{"id":"d1","baseDir":"/no/\\"such"}'],
  ['create, file dir', 'POST', '/api/sessions', [], '{"id":"d1","baseDir":"/etc/hosts"}'],
  ['create, bad dir type', 'POST', '/api/sessions', [], '{"id":"d1","baseDir":5}'],
  ['create, dir', 'POST', '/api/sessions', [], '{"id":"d1","baseDir":"/"}'],
  ['rename', 'PATCH', '/api/sessions/a', [], '{"id":"a2"}'],
  ['rename moves it to the end', 'GET', '/api/sessions'],
  ['rename, unknown', 'PATCH', '/api/sessions/a', [], '{"id":"a3"}'],
  ['rename, unknown and invalid', 'PATCH', '/api/sessions/a', [], '{'],
  ['rename, taken', 'PATCH', '/api/sessions/a2', [], '{"id":"b"}'],
  ['rename, same', 'PATCH', '/api/sessions/a2', [], '{"id":"a2"}'],
  ['rename, bad', 'PATCH', '/api/sessions/a2', [], '{"id":"X"}'],
  ['rename, none', 'PATCH', '/api/sessions/a2', [], '{}'],
  ['rename, empty', 'PATCH', '/api/sessions/a2', [], '{"id":""}'],
  ['rename, zero', 'PATCH', '/api/sessions/a2', [], '{"id":0}'],
  ['rename, null', 'PATCH', '/api/sessions/a2', [], 'null'],
  ['delete', 'DELETE', '/api/sessions/a2'],
  ['delete again', 'DELETE', '/api/sessions/a2'],
  ['publish, no PTY', 'POST', '/s/main/publish', [JSON_TYPE], '{}'],
  [
    'publish, no PTY, type with a charset',
    'POST',
    '/s/main/publish',
    [`${JSON_TYPE}; charset=utf-8`],
    '{}',
  ],
  ['publish, no type', 'POST', '/s/main/publish', [], '{}'],
  ['publish, unknown', 'POST', '/s/none/publish', [JSON_TYPE], '{}'],
  ['publish, wrong method', 'GET', '/s/main/publish'],
  ['execute, no PTY', 'POST', '/s/main/execute', [JSON_TYPE], '{}'],
  ['execute, unknown', 'POST', '/s/none/execute', [JSON_TYPE], '{}'],
  ['pid, unknown', 'GET', '/p/1'],
  ['pid, zero', 'GET', '/p/0'],
  ['pid, huge', 'GET', '/p/99999999999999999999999'],
  ['pid, not a number', 'GET', '/p/abc'],
  ['css', 'GET', '/dist/client.css'],
  ['script, any method', 'POST', '/dist/client-browser.js'],
  ['page file', 'GET', '/dist/client.html'],
  ['licences', 'GET', '/dist/THIRD_PARTY_LICENSES'],
  ['shell script', 'GET', '/dist/shell-integration/zsh/.zshenv'],
  ['page with a query', 'GET', '/s/main?vt=blood'],
  ['script with a query', 'GET', '/dist/client-browser.js?v=1'],
  ['wasm', 'GET', '/dist/WASM'],
  ['wasm, head', 'HEAD', '/dist/WASM'],
  ['wasm, compression asked', 'GET', '/dist/WASM', ['Accept-Encoding: gzip, br']],
  ['the record of the wasm is not served', 'GET', '/dist/blood-vt.wasm.json'],
  ['wasm in dist, trailing slash', 'GET', '/dist/WASM/'],
  ['dist, doubled slash', 'GET', '/dist/shell-integration//bash/webtty.bash'],
  ['dist, encoded name', 'GET', '/dist/%63lient.css'],
  ['dist, no name', 'GET', '/dist/'],
  ['dist, no slash', 'GET', '/dist'],
  ['dist, absolute', 'GET', '/dist//etc/passwd'],
  ['dist, climbing', 'GET', '/dist/../../../../../../etc/passwd'],
  ['dist, climbing encoded', 'GET', '/dist/%2e%2e/%2e%2e/%2e%2e/etc/passwd'],
  ['dist, encoded slashes', 'GET', '/dist/..%2f..%2fpackage.json'],
  ['unknown path', 'GET', '/nope'],
  ['options', 'OPTIONS', '/anything', [LOCAL]],
  [
    'options, private network',
    'OPTIONS',
    '/x',
    [LOCAL, 'Access-Control-Request-Private-Network: true'],
  ],
  [
    'options, private network, no origin',
    'OPTIONS',
    '/x',
    ['Access-Control-Request-Private-Network: true'],
  ],
  ['cors on a route', 'GET', '/api/sessions/none', [LOCAL]],
  ['cors on an error', 'POST', '/api/sessions', [LOCAL], '{'],
  ['foreign origin', 'GET', '/api/config', ['Origin: https://evil.example']],
  ['null origin', 'GET', '/api/config', ['Origin: null']],
  ['allowed origin', 'GET', '/api/server/status', [`Origin: ${SAFE}`]],
  [
    'allowed origin, default port',
    'GET',
    '/api/server/status',
    ['Origin: https://APP.example.com:443'],
  ],
  ['allowed origin, other port', 'GET', '/api/server/status', [`Origin: ${SAFE}:8443`]],
  ['other loopback origin', 'GET', '/api/server/status', ['Origin: https://[::1]:3']],
  ['subdomain of localhost', 'GET', '/api/server/status', ['Origin: http://x.localhost']],
  ['looks like localhost', 'GET', '/api/server/status', ['Origin: http://localhost.evil.example']],
  ['looks like loopback', 'GET', '/api/server/status', ['Origin: http://127.0.0.1.evil.example']],
  ['user in the origin', 'GET', '/api/server/status', ['Origin: http://localhost@evil.example']],
  ['two origins', 'GET', '/api/server/status', [LOCAL, 'Origin: https://evil.example']],
  ['the same origin twice', 'GET', '/api/server/status', [LOCAL, LOCAL]],
  ['origin in Punycode', 'GET', '/api/server/status', ['Origin: https://xn--bcher-kva.example']],
  ['origin not in ASCII', 'GET', '/api/server/status', ['Origin: https://bücher.example']],
  ['cross-site load', 'GET', '/', ['Sec-Fetch-Site: cross-site', 'Sec-Fetch-Mode: no-cors']],
  ['cross-site navigation', 'GET', '/', ['Sec-Fetch-Site: cross-site', 'Sec-Fetch-Mode: navigate']],
  ['same-site load', 'GET', '/', ['Sec-Fetch-Site: same-site', 'Sec-Fetch-Mode: no-cors']],
  ['stop from another site', 'POST', '/api/server/stop', ['Origin: https://evil.example']],
  ['foreign host', 'GET', '/', ['Host: evil.example']],
  ['foreign host and origin', 'GET', '/', ['Host: evil.example', 'Origin: http://evil.example']],
  ['host of an allowed origin', 'GET', '/api/server/status', ['Host: app.example.com']],
  ['configured host', 'GET', '/api/server/status', ['Host: my-box:2346']],
  ['configured host, trailing dot', 'GET', '/api/server/status', ['Host: MY-BOX.:1']],
  [
    'same host and origin',
    'GET',
    '/api/server/status',
    ['Host: my-box:5', 'Origin: http://my-box:5'],
  ],
  [
    'same host, other port',
    'GET',
    '/api/server/status',
    ['Host: my-box:5', 'Origin: http://my-box:6'],
  ],
  ['address as host', 'GET', '/api/server/status', ['Host: 192.168.1.5:80']],
  [
    'address as host and origin',
    'GET',
    '/api/server/status',
    ['Host: 10.0.0.1:80', 'Origin: http://10.0.0.1'],
  ],
  ['short address as host', 'GET', '/api/server/status', ['Host: 127.1']],
  ['IPv6 host', 'GET', '/api/server/status', ['Host: [::1]:2346']],
  ['localhost name', 'GET', '/api/server/status', ['Host: a.localhost']],
];

const CONFIG = JSON.stringify({
  host: '127.0.0.1',
  allowedOrigins: [
    'https://app.example.com',
    'http://my-box:2346',
    'https://bücher.example',
    '*',
    7,
  ],
  shellIntegration: 'none',
});

/** Configs whose client view has to be the same. */
const CONFIGS: [name: string, text: string][] = [
  ['empty', '{}'],
  ['a list', '[]'],
  ['a number', '5'],
  ['null', 'null'],
  ['broken', '{"port":'],
  [
    'numbers',
    '{"cols":1e2,"rows":-3,"fontSize":13.50,"scrollback":0,"scrollbackLines":5.9,"padding":1e21,"mouseScrollSpeed":1e-7}',
  ],
  [
    'numbers out of range',
    '{"scrollbackLines":-1,"padding":-0.5,"mouseScrollSpeed":0,"fontSize":1e400}',
  ],
  [
    'wrong types',
    '{"cols":"1","fontFamily":5,"cursorStyleBlink":1,"bellTitle":"x","theme":"dark","lightTheme":null,"keyboardBindings":{}}',
  ],
  ['choices', '{"cursorStyle":"block","colorScheme":"dark","rightClickBehavior":"paste"}'],
  ['unknown choices', '{"cursorStyle":"x","colorScheme":"","rightClickBehavior":"default"}'],
  ['two choices in one', '{"cursorStyle":"block bar","colorScheme":"auto light"}'],
  [
    'themes',
    '{"theme":{"red":"#f00","new":{"a":[1,null]}},"lightTheme":{},"darkTheme":{"background":"#111"}}',
  ],
  ['themes as lists', '{"theme":["x"],"darkTheme":[]}'],
  [
    'bindings',
    '{"keyboardBindings":[{"key":"Enter","mods":["Shift","bogus"],"chars":"\\u001b\\r"},{"key":"a","chars":"é\\u007f\\u2028/"},null,5,{"key":"b"},{"key":"ENTER","chars":"2","mods":["shift"],"note":{"z":1}},{"key":"k","chars":"","mods":["meta","Ctrl"]},{"key":"K","chars":"!","mods":["ctrl","meta"]},{"key":"q","chars":"q","mods":"ctrl"},{"key":"q","chars":"q","mods":null}]}',
  ],
  ['repeated keys', '{"cols":5,"cols":6,"theme":{"red":"a","red":"b"}}'],
];

describe.skipIf(!ready)('native HTTP', () => {
  let servers: Running[] = [];
  beforeAll(async () => {
    servers = await startBoth(CONFIG);
  });
  afterAll(async () => {
    await Promise.all(servers.map((s) => s.stop()));
  });

  const both = (chunks: (string | Buffer)[], wait?: number) =>
    Promise.all(servers.map(async (s) => comparable(await raw(s.port, chunks, wait), s)));

  for (const [name, method, target, headers = [], body] of CASES) {
    test(name, async () => {
      const lines = [`${method} ${target} HTTP/1.1`];
      if (!headers.some((h) => h.startsWith('Host:'))) lines.push('Host: localhost');
      lines.push(...headers);
      if (body !== undefined) lines.push(`Content-Length: ${Buffer.byteLength(body)}`);
      const request = `${lines.join('\r\n')}\r\n\r\n${body ?? ''}`;
      const [node, native] = await Promise.all(
        servers.map(async (s) =>
          comparable(await raw(s.port, [request.replace('WASM', WASM[s.name])]), s),
        ),
      );
      expect(native).toEqual(node);
      if (name.startsWith('wasm') && method === 'GET') expect(native.body).toBe('the file WASM');
    });
  }

  test('only webtty 2 has its wasm beside /dist/ too', async () => {
    const got = await Promise.all(
      servers.map((s) => raw(s.port, [`GET /${WASM[s.name]} HTTP/1.1\r\nHost: localhost\r\n\r\n`])),
    );
    expect(got.map((r) => r.status)).toEqual([200, 404]);
  });

  test('/ keeps the query when it redirects, which webtty 2 drops', async () => {
    const location = async (target: string) =>
      (await both([`GET ${target} HTTP/1.1\r\nHost: localhost\r\n\r\n`])).map(
        (r) => r.headers.location,
      );
    const [plain] = await location('/');
    expect(plain).toBe('/s/main');
    for (const [target, query] of [
      ['/', ''],
      ['/?', ''],
      ['/?vt=blood', '?vt=blood'],
      ['/index.html?a=1&b=%20?/../', '?a=1&b=%20?/../'],
      ["/?q='[a]'", '?q=%27[a]%27'],
      ['/?u=http://evil.example/%0d%0aX:1', '?u=http://evil.example/%0d%0aX:1'],
    ]) {
      const [node, native] = await location(target);
      expect([target, native]).toEqual([target, plain + query]);
      expect([target, node]).toEqual([target, plain]);
    }
  });

  // Known differences: the native HTTP parser refuses these before any route sees them.
  const STRICTER: [target: string, status: number, native: number][] = [
    ['GET /s/%zz', 404, 400],
    ['PUT /api/sessions/%zz', 400, 400],
    ['POST /s/%zz/publish', 400, 400],
    ['GET /dist/..\\..\\package.json', 404, 400],
    ['get /api/config', 400, 501],
    ['GET /?"', 302, 400],
    ['GET /?%zz', 302, 400],
    ['GET /#x', 302, 400],
  ];
  for (const [line, node, native] of STRICTER) {
    test(`stricter: ${line}`, async () => {
      const got = await both([`${line} HTTP/1.1\r\nHost: localhost\r\n\r\n`]);
      expect(got.map((r) => r.status)).toEqual([node, native]);
      expect(got[1].body).toBe('');
    });
  }

  test('a chunked body, in pieces', async () => {
    const [node, native] = await both([
      'POST /api/sessions HTTP/1.1\r\nHost: localhost\r\nTransfer-Enc',
      'oding: chunked\r\n\r\n5\r\n{"id"\r\n',
      '6;x=y\r\n:"chk"\r\n1\r\n}\r\n',
      '0\r\n\r\n',
    ]);
    expect(native).toEqual(node);
    expect(native.status).toBe(201);
  });

  test('a body of 64 KB is read, one over it drops the connection', async () => {
    const post = (n: number) =>
      both([
        `POST /api/sessions HTTP/1.1\r\nHost: localhost\r\nContent-Length: ${n}\r\n\r\n${'{"id":"'.padEnd(n, 'x')}`,
      ]);
    const [node, native] = await post(65536);
    expect(native).toEqual(node);
    const [node2, native2] = await post(65537);
    expect(native2).toEqual(node2);
    expect(native2.dropped).toBe(true);
  });

  test('two requests at once are answered in order', async () => {
    for (const s of servers) {
      const sent = 'GET /api/server/status HTTP/1.1\r\nHost: a.localhost\r\n\r\n';
      const r = await raw(s.port, [
        `${sent}GET /nope HTTP/1.1\r\nHost: localhost\r\nConnection: close\r\n\r\n`,
      ]);
      expect([s.name, r.status]).toEqual([s.name, 200]);
    }
  });

  for (const [name, text] of CONFIGS) {
    test(`config file: ${name}`, async () => {
      const replies = await Promise.all(
        servers.map(async (s) => {
          fs.writeFileSync(path.join(s.home, '.config/webtty/config.json'), text);
          const r = await raw(s.port, ['GET /api/config HTTP/1.1\r\nHost: localhost\r\n\r\n']);
          fs.writeFileSync(path.join(s.home, '.config/webtty/config.json'), CONFIG);
          return comparable(r, s);
        }),
      );
      expect(replies[1]).toEqual(replies[0]);
    });
  }

  test('an idle connection outlives the five seconds it is promised', async () => {
    const ask = 'GET /api/config HTTP/1.1\r\nHost: localhost\r\n\r\n';
    const open = await Promise.all(
      servers.map(async (s) => {
        const socket = net.connect(s.port, '127.0.0.1');
        let replies = 0;
        socket.on('data', (d) => {
          replies += d.toString('latin1').split('HTTP/1.1 200').length - 1;
        });
        socket.on('error', () => {});
        socket.write(ask);
        await sleep(5300);
        if (!socket.destroyed) socket.write(ask);
        await until(() => replies === 2);
        socket.destroy();
        return replies;
      }),
    );
    expect(open).toEqual([2, 2]);
  });

  test('a first start writes the same config file', async () => {
    const fresh = await startBoth();
    const files = fresh.map((s) =>
      fs.readFileSync(path.join(s.home, '.config/webtty/config.json'), 'utf8'),
    );
    await Promise.all(fresh.map((s) => s.stop()));
    expect(files[1]).toBe(files[0]);
  });

  test('stop answers, then the server ends with code 0', async () => {
    const pair = await startBoth(CONFIG);
    const replies = await Promise.all(
      pair.map(async (s) =>
        comparable(
          await raw(s.port, ['POST /api/server/stop HTTP/1.1\r\nHost: localhost\r\n\r\n']),
          s,
        ),
      ),
    );
    await until(() => pair.every((s) => s.process.exitCode !== null));
    expect(replies[1]).toEqual(replies[0]);
    expect(pair.map((s) => s.process.exitCode)).toEqual([0, 0]);
    await Promise.all(pair.map((s) => s.stop()));
  });
});
