// What a broken or hostile client can do to the native server: malformed HTTP and WebSocket
// frames, connections that stop half-way, more connections than files. The server must answer
// or close, and keep serving the others. Close codes are compared with webtty 2.
import { afterAll, beforeAll, describe, expect, setDefaultTimeout, test } from 'bun:test';
import { spawn } from 'node:child_process';
import crypto from 'node:crypto';
import fs from 'node:fs';
import net from 'node:net';
import {
  freePort,
  NATIVE,
  type Running,
  raw,
  ready,
  sleep,
  startServer,
  tempHome,
  until,
} from './servers';

// A busy machine can take seconds to start a program.
setDefaultTimeout(30000);

const UPGRADE = (path: string) =>
  `GET ${path} HTTP/1.1\r\nHost: localhost\r\nConnection: Upgrade\r\nUpgrade: websocket\r\n` +
  'Sec-WebSocket-Version: 13\r\nSec-WebSocket-Key: dGhlIHNhbXBsZSBub25jZQ==\r\n\r\n';

/** A client frame; `mask: false` and other first bytes make it a broken one. */
function frame(first: number, body: Buffer | string, { mask = true, length = -1 } = {}): Buffer {
  const data = Buffer.from(body);
  const n = length < 0 ? data.length : length;
  const bit = mask ? 0x80 : 0;
  const head =
    n < 126
      ? Buffer.from([first, bit | n])
      : n < 65536
        ? Buffer.from([first, bit | 126, n >> 8, n & 255])
        : Buffer.concat([Buffer.from([first, bit | 127]), big(n)]);
  if (!mask) return Buffer.concat([head, data]);
  const key = crypto.randomBytes(4);
  return Buffer.concat([head, key, data.map((b, i) => b ^ key[i % 4])]);
}

function big(n: number) {
  const b = Buffer.alloc(8);
  b.writeBigUInt64BE(BigInt(n));
  return b;
}

/** Opens a WebSocket by hand, sends `frames` and reads until the server ends; its close code. */
function wsRaw(port: number, path: string, frames: Buffer[], ms = 1500): Promise<string> {
  return new Promise((resolve) => {
    const socket = net.connect(port, '127.0.0.1');
    let data = Buffer.alloc(0);
    let open = false;
    const end = (how: string) => {
      clearTimeout(timer);
      socket.destroy();
      resolve(how);
    };
    const timer = setTimeout(() => end('still open'), ms);
    socket.on('data', (d: Buffer) => {
      data = Buffer.concat([data, d]);
      const at = data.indexOf('\r\n\r\n');
      if (!open && at >= 0) {
        open = true;
        data = data.subarray(at + 4);
        for (const f of frames) socket.write(f);
      }
      while (open && data.length >= 2) {
        const short = data[1] & 127;
        const head = short === 126 ? 4 : short === 127 ? 10 : 2;
        if (data.length < head) break;
        const n =
          short === 126
            ? data.readUInt16BE(2)
            : short === 127
              ? Number(data.readBigUInt64BE(2))
              : short;
        if (data.length < head + n) break;
        const body = data.subarray(head, head + n);
        if (data[0] === 0x88) return end(`close ${n >= 2 ? body.readUInt16BE(0) : 'empty'}`);
        if (data[0] === 0x8a) return end(`pong ${body}`);
        data = data.subarray(head + n);
      }
    });
    socket.on('error', () => end('dropped'));
    socket.on('close', () => end('dropped'));
    socket.on('connect', () => socket.write(UPGRADE(path)));
  });
}

const rss = (pid: number) =>
  Number(Bun.spawnSync(['ps', '-o', 'rss=', '-p', String(pid)]).stdout.toString()) / 1024;

describe.skipIf(!ready)('bad input', () => {
  let node: Running;
  let native: Running;
  const config = JSON.stringify({ shell: '/bin/sh' });

  beforeAll(async () => {
    [node, native] = await Promise.all([
      startServer('node', config),
      startServer('native', config),
    ]);
    for (const s of [node, native])
      for (const id of ['x', 'keep'])
        await fetch(`${s.base}/api/sessions`, { method: 'POST', body: JSON.stringify({ id }) });
  });
  afterAll(() => Promise.all([node.stop(), native.stop()]));

  const answers = async (s = native) => {
    const from = performance.now();
    expect((await fetch(`${s.base}/api/server/status`)).status).toBe(200);
    return performance.now() - from;
  };

  test.each([
    ['not HTTP', 'hello\r\n\r\n'],
    ['TLS', Buffer.from('16030100f8010000f4030366', 'hex')],
    ['no version', 'GET /\r\n\r\n'],
    ['HTTP/2', 'PRI * HTTP/2.0\r\n\r\nSM\r\n\r\n'],
    ['no host', 'GET /api/server/status HTTP/1.1\r\n\r\n'],
    [
      'two hosts',
      'GET /api/server/status HTTP/1.1\r\nHost: localhost\r\nHost: evil.example\r\n\r\n',
    ],
    ['a header without a colon', 'GET / HTTP/1.1\r\nHost: localhost\r\nbroken\r\n\r\n'],
    ['a space before the colon', 'GET / HTTP/1.1\r\nHost : localhost\r\n\r\n'],
    ['a folded header', 'GET / HTTP/1.1\r\nHost: localhost\r\nX: a\r\n b\r\n\r\n'],
    ['a NUL in a header', 'GET / HTTP/1.1\r\nHost: localhost\r\nX: a\0b\r\n\r\n'],
    ['bare line feeds', 'GET /api/server/status HTTP/1.1\nHost: evil.example\n\n'],
    [
      'two lengths',
      'POST /api/sessions HTTP/1.1\r\nHost: localhost\r\nContent-Length: 2\r\nContent-Length: 3\r\n\r\n{}x',
    ],
    [
      'length and chunks',
      'POST /api/sessions HTTP/1.1\r\nHost: localhost\r\nContent-Length: 4\r\nTransfer-Encoding: chunked\r\n\r\n0\r\n\r\n',
    ],
    [
      'a negative length',
      'POST /api/sessions HTTP/1.1\r\nHost: localhost\r\nContent-Length: -1\r\n\r\n',
    ],
    [
      'a huge length',
      'POST /api/sessions HTTP/1.1\r\nHost: localhost\r\nContent-Length: 99999999999999999999\r\n\r\n',
    ],
    [
      'an unknown coding',
      'POST /api/sessions HTTP/1.1\r\nHost: localhost\r\nTransfer-Encoding: gzip\r\n\r\n',
    ],
    [
      'a bad chunk size',
      'POST /api/sessions HTTP/1.1\r\nHost: localhost\r\nTransfer-Encoding: chunked\r\n\r\nzz\r\n{}\r\n',
    ],
    [
      'a huge chunk size',
      'POST /api/sessions HTTP/1.1\r\nHost: localhost\r\nTransfer-Encoding: chunked\r\n\r\nffffffffffffffff\r\n{}\r\n',
    ],
    ['a head over 16 KB', `GET / HTTP/1.1\r\nHost: localhost\r\nX: ${'x'.repeat(20000)}\r\n\r\n`],
    ['a line that never ends', `GET /${'x'.repeat(40000)}`],
  ] as [string, string | Buffer][])('HTTP: %s is refused', async (_name, data) => {
    const reply = await raw(native.port, [data], 600);
    expect([0, 400, 403, 411, 413, 414, 431, 501, 505]).toContain(reply.status);
    if (reply.status) expect(reply.closed).toBe(true);
    await answers();
  });

  test.each([
    ['ping', [frame(0x89, 'hi')]],
    ['unmasked', [frame(0x81, 'ls', { mask: false })]],
    ['reserved bit', [frame(0xc1, 'ls')]],
    ['unknown opcode', [frame(0x83, 'ls')]],
    ['unknown control opcode', [frame(0x8b, 'ls')]],
    ['a long ping', [frame(0x89, 'x'.repeat(126))]],
    ['a ping in pieces', [frame(0x09, 'x')]],
    ['a continuation of nothing', [frame(0x80, 'x')]],
    ['a new message inside another', [frame(0x01, 'x'), frame(0x81, 'y')]],
    ['text that is not UTF-8', [frame(0x81, Buffer.from([0xff, 0xfe]))]],
    ['over 100 MB announced', [frame(0x82, '', { length: 104857601 })]],
    ['2^63 announced', [frame(0x82, '', { length: 2 ** 63 })]],
    ['close', [frame(0x88, Buffer.from([3, 0xe8]))]],
    ['close without a code', [frame(0x88, '')]],
    ['close with half a code', [frame(0x88, 'x')]],
    ['close with a reserved code', [frame(0x88, Buffer.from([3, 0xed]))]],
    ['close with a bad reason', [frame(0x88, Buffer.from([3, 0xe8, 0xff]))]],
  ] as [string, Buffer[]][])('WebSocket: %s ends as on webtty 2', async (_name, frames) => {
    const [a, b] = await Promise.all([node, native].map((s) => wsRaw(s.port, '/ws/x/pty', frames)));
    expect(b).toBe(a);
    await answers();
  });

  test('a WebSocket handshake without its headers is refused', async () => {
    const whole = UPGRADE('/ws/x/pty');
    for (const [from, to] of [
      ['Sec-WebSocket-Key: dGhlIHNhbXBsZSBub25jZQ==\r\n', ''],
      ['dGhlIHNhbXBsZSBub25jZQ==', 'short'],
      ['Version: 13', 'Version: 7'],
      ['GET', 'POST'],
    ]) {
      const replies = await Promise.all(
        [node, native].map((s) => raw(s.port, [whole.replace(from, to)], 400)),
      );
      expect(replies[1].status).not.toBe(101);
      expect([to, replies[1].status >= 400 || replies[1].closed]).toEqual([to, true]);
    }
  });

  test('random bytes, as HTTP and as frames', async () => {
    for (let i = 0; i < 60; i++) {
      const junk = crypto.randomBytes(1 + ((i * 97) % 3000));
      await Promise.all([
        raw(native.port, [junk], 60),
        raw(native.port, ['GET / HTTP/1.1\r\nHost: localhost\r\n', junk], 60),
        wsRaw(native.port, '/ws/x/events', [junk], 60),
      ]);
    }
    await answers();
  }, 15000);

  test('a message of 100 MB that is announced but not sent takes no memory', async () => {
    const before = rss(native.process.pid ?? 0);
    const sockets = await Promise.all(
      Array.from({ length: 20 }, async () => {
        const s = net.connect(native.port, '127.0.0.1');
        s.on('error', () => {});
        const upgraded = new Promise((resolve) => s.once('data', resolve));
        s.write(UPGRADE('/ws/x/events'));
        await upgraded;
        s.write(frame(0x82, 'x'.repeat(1000), { length: 100_000_000 }));
        return s;
      }),
    );
    await sleep(300);
    await answers();
    expect(rss(native.process.pid ?? 0) - before).toBeLessThan(20);
    for (const s of sockets) s.destroy();
  });

  test('a request head that arrives byte by byte is answered', async () => {
    const head = 'GET /api/server/status HTTP/1.1\r\nHost: localhost\r\n\r\n';
    const reply = await raw(native.port, [...head], 4000);
    expect(reply.status).toBe(200);
  });

  test('a client that closes its sending half still gets its reply', async () => {
    const got = await new Promise<string>((resolve) => {
      const s = net.connect({ port: native.port, host: '127.0.0.1', allowHalfOpen: true });
      let text = '';
      s.on('data', (d) => {
        text += d;
      });
      s.on('end', () => {
        s.destroy();
        resolve(text);
      });
      s.end('GET /api/server/status HTTP/1.1\r\nHost: localhost\r\nConnection: close\r\n\r\n');
    });
    expect(got).toContain('200 OK');
  });

  test('500 idle and half-finished connections do not slow the others, and leave nothing', async () => {
    const pid = native.process.pid ?? 0;
    const files = () =>
      fs.existsSync(`/proc/${pid}/fd`)
        ? fs.readdirSync(`/proc/${pid}/fd`).length
        : Bun.spawnSync(['lsof', '-nP', '-p', String(pid)])
            .stdout.toString()
            .split('\n').length;
    const before = files();
    const sockets = Array.from({ length: 500 }, (_, i) => {
      const s = net.connect(native.port, '127.0.0.1');
      s.on('error', () => {});
      if (i % 3 === 1) s.write('GET / HTTP/1.1\r\nHost: loc');
      if (i % 3 === 2) s.write(UPGRADE('/ws/x/events'));
      return s;
    });
    await until(() => files() > before + 400);
    expect(files()).toBeGreaterThan(before + 400);
    expect(await answers()).toBeLessThan(200);
    for (const s of sockets) s.destroy();
    await until(() => files() < before + 10);
    expect(files()).toBeLessThan(before + 10);
  }, 20000);

  test('the server still runs, with its sessions', async () => {
    const list = (await (await fetch(`${native.base}/api/sessions`)).json()) as { id: string }[];
    expect(list.map((s) => s.id)).toContain('keep');
    expect(native.process.exitCode).toBeNull();
  });
});

describe.skipIf(!ready)('without free files', () => {
  test('the server waits, does not spin, and goes on when files are free again', async () => {
    const home = tempHome('{"shell":"/bin/sh"}');
    const port = await freePort();
    const child = spawn('/bin/sh', ['-c', 'ulimit -n 40; exec "$0" serve', NATIVE], {
      env: { ...process.env, HOME: home, PORT: String(port) },
      stdio: 'ignore',
    });
    const base = `http://127.0.0.1:${port}`;
    const answersNow = () =>
      fetch(`${base}/api/sessions`, { signal: AbortSignal.timeout(1000) }).then(
        (r) => r.ok,
        () => false,
      );
    await until(answersNow);
    const sockets = Array.from({ length: 80 }, () =>
      net.connect(port, '127.0.0.1').on('error', () => {}),
    );
    await sleep(500);
    const cpu = () =>
      Bun.spawnSync(['ps', '-o', 'time=', '-p', String(child.pid)])
        .stdout.toString()
        .trim();
    const from = cpu();
    await sleep(1000);
    const seconds = (t: string) => Number(t.split(':').at(-1));
    expect(seconds(cpu()) - seconds(from)).toBeLessThan(0.3);
    for (const s of sockets) s.destroy();
    await until(answersNow, 10_000);
    expect((await fetch(`${base}/api/sessions`)).status).toBe(200);
    const gone = new Promise((r) => child.once('exit', r));
    child.kill('SIGTERM');
    expect(await gone).toBe(0);
    fs.rmSync(home, { recursive: true, force: true });
  }, 20000);
});
