// Starts the server of webtty 2 and the native one side by side for the comparison tests, each
// with its own HOME (test support). webtty 2 is the published package (ADR 080, ADR 081), on
// Node; the native program must be built.
import { type ChildProcess, spawn, spawnSync } from 'node:child_process';
import fs from 'node:fs';
import net from 'node:net';
import os from 'node:os';
import path from 'node:path';
import { WEBTTY_2_DIST } from '../../../src/client/vendor/tests/support/ghostty';

const root = path.resolve(import.meta.dirname, '../../..');
export const NATIVE = process.env.WEBTTY_NATIVE || path.join(root, 'native/webtty/webtty');
const WEBTTY_2 = path.join(root, WEBTTY_2_DIST);
export const NODE_SERVER = path.join(WEBTTY_2, 'server/index.js');
export const NODE_CLI = path.join(WEBTTY_2, 'cli/index.js');

/** The files each of them serves under `/dist/`; the program has them built in. */
export const DIST: Record<Running['name'], string> = {
  node: WEBTTY_2,
  native: path.join(root, 'dist'),
};

/** What each of them calls its own version. */
export const VERSION: Record<Running['name'], string> = {
  node: versionIn(path.join(WEBTTY_2, '..')),
  // As it says: a build can be of a version that is not in package.json
  native: spawnSync(NATIVE, ['--version'], { encoding: 'utf8' }).stdout?.trim() ?? '',
};

function versionIn(folder: string): string {
  return JSON.parse(fs.readFileSync(path.join(folder, 'package.json'), 'utf8')).version;
}

/**
 * Whether the program and the page in it are built; the comparison tests are skipped without. With WEBTTY_NATIVE set, as
 * CI does, they fail instead.
 */
export const ready = [NATIVE, path.join(DIST.native, 'client.html')].every((file) => {
  if (fs.existsSync(file)) return true;
  if (process.env.WEBTTY_NATIVE) throw new Error(`not built: ${file}`);
  return false;
});

export interface Running {
  name: 'node' | 'native';
  port: number;
  base: string;
  home: string;
  process: ChildProcess;
  log: () => string;
  stop: () => Promise<void>;
}

export const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

/** Waits until `done` holds, or `ms` have passed; what follows then shows what is missing. */
export async function until(done: () => boolean | Promise<boolean>, ms = 5000): Promise<void> {
  const end = Date.now() + ms;
  while (!(await done()) && Date.now() < end) await sleep(3);
}

export function freePort(): Promise<number> {
  return new Promise((resolve) => {
    const s = net.createServer().listen(0, '127.0.0.1', () => {
      const { port } = s.address() as net.AddressInfo;
      s.close(() => resolve(port));
    });
  });
}

/** A fresh home directory with an optional config file. */
export function tempHome(config?: string): string {
  const home = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'webtty-native-')));
  if (config !== undefined) {
    fs.mkdirSync(path.join(home, '.config/webtty'), { recursive: true });
    fs.writeFileSync(path.join(home, '.config/webtty/config.json'), config);
  }
  return home;
}

export async function startServer(
  name: Running['name'],
  config?: string,
  env: Record<string, string> = {},
): Promise<Running> {
  const home = tempHome(config);
  const port = await freePort();
  const argv = name === 'native' ? [NATIVE, 'serve'] : ['node', NODE_SERVER];
  const child = spawn(argv[0], argv.slice(1), {
    cwd: home,
    env: { ...process.env, HOME: home, PORT: String(port), SHELL: '/bin/bash', ...env },
    stdio: ['ignore', 'pipe', 'pipe'],
  });
  let text = '';
  child.stdout?.on('data', (d) => {
    text += d;
  });
  child.stderr?.on('data', (d) => {
    text += d;
  });
  const until = Date.now() + 10000;
  while (!text.includes('listening on') && child.exitCode === null && Date.now() < until)
    await sleep(10);
  if (!text.includes('listening on')) throw new Error(`${name} did not start: ${text}`);
  return {
    name,
    port,
    base: `http://127.0.0.1:${port}`,
    home,
    process: child,
    log: () => text,
    stop: async () => {
      if (child.exitCode === null && child.signalCode === null) {
        const gone = new Promise((r) => child.once('exit', r));
        child.kill('SIGINT');
        await Promise.race([gone, sleep(3000)]);
        if (child.exitCode === null && child.signalCode === null) child.kill('SIGKILL');
      }
      fs.rmSync(home, { recursive: true, force: true });
    },
  };
}

/** Both servers with the same config. */
export async function startBoth(config?: string, env?: Record<string, string>): Promise<Running[]> {
  return Promise.all([startServer('node', config, env), startServer('native', config, env)]);
}

export interface Reply {
  /** 0 when the connection ended without a reply. */
  status: number;
  headers: Record<string, string>;
  body: string;
  /** Whether the server closed the connection. */
  closed: boolean;
}

/** Sends raw bytes and reads one reply; `chunks` are sent one after another. */
export function raw(port: number, chunks: (string | Buffer)[], waitMs = 1500): Promise<Reply> {
  return new Promise((resolve) => {
    let data: Buffer = Buffer.alloc(0);
    let closed = false;
    const socket = net.connect(port, '127.0.0.1');
    const finish = () => {
      clearTimeout(timer);
      socket.destroy();
      resolve({ ...parseReply(data), closed });
    };
    const timer = setTimeout(finish, waitMs);
    socket.on('data', (d: Buffer) => {
      data = Buffer.concat([data, d]);
      if (isWhole(data)) setTimeout(finish, 30);
    });
    socket.on('error', () => {
      closed = true;
      finish();
    });
    socket.on('close', () => {
      closed = true;
      finish();
    });
    socket.on('connect', async () => {
      for (const c of chunks) {
        if (socket.destroyed) return;
        socket.write(c);
        if (chunks.length > 1) await sleep(20);
      }
    });
  });
}

function splitHead(data: Buffer): { head: string; rest: Buffer } | null {
  let from = 0;
  for (;;) {
    const at = data.indexOf('\r\n\r\n', from);
    if (at < 0) return null;
    const head = data.subarray(from, at).toString('latin1');
    if (!head.startsWith('HTTP/1.1 100')) return { head, rest: data.subarray(at + 4) };
    from = at + 4;
  }
}

function headersOf(head: string): Record<string, string> {
  return Object.fromEntries(
    head
      .split('\r\n')
      .slice(1)
      .map((l) => [l.slice(0, l.indexOf(':')).toLowerCase(), l.slice(l.indexOf(':') + 1).trim()]),
  );
}

function isWhole(data: Buffer): boolean {
  const parts = splitHead(data);
  if (!parts) return false;
  const h = headersOf(parts.head);
  if (h['transfer-encoding'] === 'chunked')
    return parts.rest.toString('latin1').endsWith('0\r\n\r\n');
  return parts.rest.length >= Number(h['content-length'] ?? 0);
}

function parseReply(data: Buffer): Omit<Reply, 'closed'> {
  const parts = splitHead(data);
  if (!parts) return { status: 0, headers: {}, body: '' };
  const headers = headersOf(parts.head);
  let body = parts.rest;
  if (headers['transfer-encoding'] === 'chunked') {
    const pieces: Buffer[] = [];
    for (let at = 0; at < body.length; ) {
      const end = body.indexOf('\r\n', at);
      const size = Number.parseInt(body.subarray(at, end).toString(), 16);
      if (!size) break;
      pieces.push(body.subarray(end + 2, end + 2 + size));
      at = end + 2 + size + 2;
    }
    body = Buffer.concat(pieces);
  }
  return { status: Number(parts.head.split(' ')[1]), headers, body: body.toString('utf8') };
}
