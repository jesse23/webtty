// What the CLI says when the server refuses, breaks off or is another program: a small HTTP
// server sends the replies, to the CLI of webtty 2 and the native one (ADR 063).
import { describe, expect, setDefaultTimeout, test } from 'bun:test';
import { spawn } from 'node:child_process';
import fs from 'node:fs';
import http from 'node:http';
import type { AddressInfo } from 'node:net';
import { NATIVE, NODE_CLI, ready, tempHome, VERSION } from './servers';

setDefaultTimeout(30000);

const CLIS = { node: ['node', NODE_CLI], native: [NATIVE] };

/**
 * The status and the body for `METHOD /path`, `null` for a connection that breaks. Without one: no
 * sessions, and not found.
 */
type Replies = Record<string, [status: number, body: unknown] | null>;

const LIST = 'GET /api/sessions';
/** What only the native CLI asks: whether the server is of its version (old-server.test.ts). */
const CHECKS: Replies = {
  'GET /dist/client-browser.js': [200, ''],
  'GET /api/server/status': [200, { version: VERSION.native }],
};

/** Runs the CLI against a server with these replies: what it prints, its exit code, its requests. */
async function ask(name: keyof typeof CLIS, args: string[], replies: Replies, config: object = {}) {
  const requests: string[] = [];
  const server = http.createServer(async (req, res) => {
    let sent = '';
    for await (const chunk of req) sent += chunk;
    const route = `${req.method} ${req.url}`;
    if (route !== LIST && !(route in CHECKS)) requests.push(`${route} ${sent}`.trim());
    const reply = route in CHECKS ? CHECKS[route] : replies[route];
    if (reply === null) return req.socket.destroy();
    const [status, body] = reply ?? (route === LIST ? [200, []] : [404, {}]);
    res.writeHead(status).end(typeof body === 'string' ? body : JSON.stringify(body));
  });
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
  const port = `${(server.address() as AddressInfo).port}`;
  const home = tempHome(JSON.stringify({ port: Number(port), ...config }));
  const child = spawn(CLIS[name][0], [...CLIS[name].slice(1), ...args], {
    env: { ...process.env, HOME: home, WEBTTY_NO_OPEN: '1' },
    stdio: ['ignore', 'pipe', 'pipe'],
  });
  let out = '';
  let err = '';
  child.stdout.on('data', (d) => {
    out += d;
  });
  child.stderr.on('data', (d) => {
    err += d;
  });
  const code = await new Promise((resolve) => child.on('close', resolve));
  server.closeAllConnections();
  server.close();
  fs.rmSync(home, { recursive: true, force: true });
  return { out: out.replaceAll(port, 'PORT'), err: err.replaceAll(port, 'PORT'), code, requests };
}

const lines = (...messages: object[]) => messages.map((m) => `${JSON.stringify(m)}\n`).join('');
const stdout = (data: string) => ({ stream: 'stdout', data });
const CREATE = 'POST /api/sessions';
const RUN = 'POST /s/x/execute';
const run = ['run', 'x', 'c'];

const CASES: [name: string, args: string[], Replies, out: string, err: string, code: number][] = [
  ['go: refused', ['go', 'x'], { [CREATE]: [500, { error: 'bad' }] }, '', 'bad', 1],
  [
    'go: refused without a reason',
    ['go', 'x'],
    { [CREATE]: [503, {}] },
    '',
    'failed to create session (503)',
    1,
  ],
  [
    'rm: refused',
    ['rm', 'x'],
    { 'DELETE /api/sessions/x': [500, {}] },
    '',
    'rm failed (status: 500)',
    1,
  ],
  [
    'mv: refused',
    ['mv', 'x', 'y'],
    { 'PATCH /api/sessions/x': [409, { error: 'taken' }] },
    '',
    'taken',
    1,
  ],
  [
    'mv: refused without a reason',
    ['mv', 'x', 'y'],
    { 'PATCH /api/sessions/x': [400, {}] },
    '',
    'rename failed (400)',
    1,
  ],
  ['stop: refused', ['stop'], { 'POST /api/server/stop': [500, 'no'] }, '', 'stop failed', 1],
  [
    'run: no shell',
    ['run', 'x'],
    { 'GET /api/sessions/x': [200, {}] },
    '',
    'failed to start PTY: failed to connect to PTY',
    1,
  ],
  ['run: refused', run, { [RUN]: [500, 'no'] }, '', 'run failed (500)', 1],
  [
    'run: the server breaks off',
    run,
    { [RUN]: [200, lines(stdout('part\n'), { other: true })] },
    'part\n',
    'connection closed unexpectedly',
    1,
  ],
  [
    'run: the last line is cut off',
    run,
    { [RUN]: [200, '{"exit":0}'] },
    '',
    'connection closed unexpectedly',
    1,
  ],
  ['run: the server goes away', run, { [RUN]: null }, '', 'server is not running', 1],
  [
    'stop: the server stays',
    ['stop'],
    { 'POST /api/server/stop': [200, ''] },
    '',
    'stop failed',
    1,
  ],
  ['run: no exit code', run, { [RUN]: [200, lines({ exit: null })] }, '', '', 1],
  ['run: an error', run, { [RUN]: [200, lines({ exit: 1, error: 'lost' })] }, '', 'lost', 1],
  [
    'run: the exit is the end',
    run,
    { [RUN]: [200, lines(stdout('a\n'), { exit: 3 }, stdout('b\n'))] },
    'a\n',
    '',
    3,
  ],
  ['run: the list is refused', run, { [LIST]: [500, []] }, '', 'server is not running', 1],
  ['run: no list', run, { [LIST]: [200, {}] }, '', 'server is not running', 1],
  ['run: a page, not a list', run, { [LIST]: [200, '<html>'] }, '', 'server is not running', 1],
];

describe.skipIf(!ready)('the CLI names what went wrong, as webtty 2 does', () => {
  test.each(CASES)('%s', async (_name, args, replies, out, err, code) => {
    const [node, native] = await Promise.all([
      ask('node', args, replies),
      ask('native', args, replies),
    ]);
    expect(native).toEqual(node);
    expect([native.out, native.code]).toEqual([out, code]);
    expect(native.err).toContain(err);
  });

  test('the address of a host in IPv6 has brackets', async () => {
    const replies: Replies = { 'GET /api/sessions/x': [200, {}] };
    for (const name of ['node', 'native'] as const)
      for (const host of ['::1', '[::1]'])
        expect((await ask(name, ['go', 'x'], replies, { host })).out).toBe(
          'http://[::1]:PORT/s/x\n',
        );
  });
});

describe.skipIf(!ready)('another program has the port', () => {
  test.each([
    ['a page', 200, '<html>'],
    ['an object', 200, {}],
    ['an error', 404, 'Not Found'],
  ])('ls does not take %s for an empty list', async (_name, status, body) => {
    const { out, err, code } = await ask('native', ['ls'], { [LIST]: [status, body] });
    expect([out, code]).toEqual(['', 1]);
    expect(err).toBe('webtty: port PORT answers, but not as webtty does\n');
  });

  test('start gives up', async () => {
    const { out, err, code } = await ask('native', ['start'], { [LIST]: [404, 'Not Found'] });
    expect([out, err, code]).toEqual(['', 'webtty: server did not start in time\n', 1]);
  });
});
