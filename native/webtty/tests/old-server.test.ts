// What the CLI says when the server that runs is not of its version: one of webtty 2, with its
// files there or replaced by an update, or another version 3.
import { afterEach, describe, expect, setDefaultTimeout, test } from 'bun:test';
import { spawn } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import {
  freePort,
  NATIVE,
  NODE_SERVER,
  ready,
  startServer,
  tempHome,
  until,
  VERSION,
} from './servers';

// A busy machine can take seconds to start a program.
setDefaultTimeout(30000);

const MINE = VERSION.native;
const WAY_OUT =
  'To change to this version: `webtty stop`, then `webtty start`. The stop closes all open sessions.\n';
const OTHER = (version: string) =>
  `webtty: the running server is version ${version}; this is version ${MINE}.\n${WAY_OUT}`;
const OTHER_NO_PAGE = (version: string) =>
  `webtty: the running server is version ${version} and has lost its page; this is version ${MINE}.\n${WAY_OUT}`;
const NO_PAGE = `webtty: the running server has lost its page, probably because webtty was updated to ${MINE}.\n${WAY_OUT}`;

const cleanups: (() => unknown)[] = [];
afterEach(async () => {
  for (const cleanup of cleanups.splice(0).reverse()) await cleanup();
});

/** The CLI for the server on `port`, with a browser that only writes down what it is to open. */
function cliFor(port: number) {
  const home = tempHome(JSON.stringify({ port }));
  cleanups.push(() => fs.rmSync(home, { recursive: true, force: true }));
  const opened = path.join(home, 'opened');
  for (const name of ['open', 'xdg-open'])
    fs.writeFileSync(path.join(home, name), `#!/bin/sh\necho "$1" >> '${opened}'\n`, {
      mode: 0o755,
    });
  const run = async (...args: string[]) => {
    const { WEBTTY_NO_OPEN: _, NODE_ENV: __, ...env } = process.env;
    const p = Bun.spawn([NATIVE, ...args], {
      env: { ...env, HOME: home, SHELL: '/bin/sh', PATH: `${home}:${process.env.PATH}` },
      stdin: 'ignore',
      stdout: 'pipe',
      stderr: 'pipe',
    });
    const [out, err] = await Promise.all([
      new Response(p.stdout).text(),
      new Response(p.stderr).text(),
    ]);
    return { out, err, code: await p.exited };
  };
  /** What the browser was told to open. It runs by itself, so `count` pages are waited for. */
  const pages = async (count: number) => {
    const read = () => (fs.existsSync(opened) ? fs.readFileSync(opened, 'utf8').split('\n') : []);
    await until(() => read().length > count, count ? 5000 : 300);
    return read().filter(Boolean);
  };
  return { run, pages };
}

/** webtty 2 from a copy of its package, as an update can take the files of a running one. */
async function startWebtty2() {
  const folder = tempHome();
  fs.cpSync(path.join(NODE_SERVER, '../../..'), folder, { recursive: true, dereference: true });
  // What it needs is found from the copy as well
  fs.symlinkSync(path.resolve('node_modules'), path.join(folder, 'node_modules'));
  const port = await freePort();
  const child = spawn('node', [path.join(folder, 'dist/server/index.js')], {
    cwd: folder,
    env: { ...process.env, HOME: folder, PORT: String(port), SHELL: '/bin/sh' },
    stdio: 'ignore',
  });
  cleanups.push(async () => {
    const gone = new Promise((r) => child.once('exit', r));
    if (child.exitCode === null && child.kill('SIGKILL')) await gone;
    fs.rmSync(folder, { recursive: true, force: true });
  });
  const base = `http://127.0.0.1:${port}`;
  const answers = () =>
    fetch(`${base}/api/sessions`).then(
      () => true,
      () => false,
    );
  await until(answers, 10000);
  return {
    port,
    base,
    /** What `bun i -g` leaves of it: the package.json of version 3, and no page. */
    update: () => {
      fs.rmSync(path.join(folder, 'dist'), { recursive: true });
      const text = JSON.stringify({ name: 'webtty', version: MINE });
      fs.writeFileSync(path.join(folder, 'package.json'), text);
    },
  };
}

/** The server `behind`, but what `reply` gives comes from there. */
function front(behind: string, reply: (path: string) => Response | undefined): number {
  const server = Bun.serve({
    port: 0,
    hostname: '127.0.0.1',
    fetch: async (request) => {
      const { pathname } = new URL(request.url);
      const own = reply(pathname);
      if (own) return own;
      const body = request.method === 'GET' ? undefined : await request.text();
      return fetch(behind + pathname, { method: request.method, body, headers: request.headers });
    },
  });
  cleanups.push(() => server.stop(true));
  return server.port ?? 0;
}

describe.skipIf(!ready)('a running server of another version', () => {
  test('webtty 2 with its files there: start and go name both versions, go opens the page', async () => {
    const { port } = await startWebtty2();
    const { run, pages } = cliFor(port);
    const note = OTHER(VERSION.node);
    expect(await run('start')).toEqual({ out: 'webtty is already running\n', err: note, code: 0 });
    const url = (id: string) => `http://127.0.0.1:${port}/s/${id}`;
    expect(await run('go', 'x')).toEqual({ out: `${url('x')}\n`, err: note, code: 0 });
    expect(await pages(1)).toEqual([url('x')]);
    expect(await run()).toEqual({ out: `${url('main')}\n`, err: note, code: 0 });
    expect(await pages(2)).toEqual([url('x'), url('main')]);
  });

  test.each([
    ['before it was asked for its version, it gives the new one', false],
    ['after that, it gives its own', true],
  ])('webtty 2 that was updated: %s', async (_, asked) => {
    const { port, base, update } = await startWebtty2();
    if (asked) await fetch(`${base}/api/server/status`);
    update();
    const { version } = await (await fetch(`${base}/api/server/status`)).json();
    expect(version).toBe(asked ? VERSION.node : MINE);
    const { run, pages } = cliFor(port);
    const note = asked ? OTHER_NO_PAGE(VERSION.node) : NO_PAGE;
    expect(await run('start')).toEqual({ out: 'webtty is already running\n', err: note, code: 0 });
    expect(await run('go', 'x')).toEqual({ out: '', err: note, code: 1 });
    expect(await run()).toEqual({ out: '', err: note, code: 1 });
    expect(await pages(0)).toEqual([]);
    // No session was made for a page that does not open
    expect(await (await fetch(`${base}/api/sessions`)).json()).toEqual([]);
    // The way out is the one it names
    expect(await run('stop')).toEqual({ out: 'webtty stopped\n', err: '', code: 0 });
    expect(await run('start')).toEqual({ out: 'webtty started\n', err: '', code: 0 });
    cleanups.push(() => run('stop'));
    expect((await run('go', 'x')).err).toBe('');
  });

  test('the commands that need no page work on it and say nothing, only run <id> does', async () => {
    const { port, update } = await startWebtty2();
    update();
    const { run } = cliFor(port);
    const url = `http://127.0.0.1:${port}/s/x\n`;
    expect(await run('run', 'x')).toEqual({ out: url, err: NO_PAGE, code: 0 });
    expect(await run('run', 'x', 'sh', '-c', 'echo hi; exit 4')).toEqual({
      out: 'hi\n',
      err: '',
      code: 4,
    });
    expect(await run('ls')).toMatchObject({ err: '', code: 0 });
    expect(await run('mv', 'x', 'y')).toEqual({ out: 'renamed x → y\n', err: '', code: 0 });
    expect(await run('rm', 'y')).toMatchObject({ err: '', code: 0 });
  });

  test('another version 3 is named, and its page opens', async () => {
    const real = await startServer('native');
    cleanups.push(real.stop);
    const port = front(real.base, (at) =>
      at === '/api/server/status' ? Response.json({ version: '3.9.1' }) : undefined,
    );
    const { run, pages } = cliFor(port);
    const url = `http://127.0.0.1:${port}/s/x`;
    expect(await run('go', 'x')).toEqual({ out: `${url}\n`, err: OTHER('3.9.1'), code: 0 });
    expect(await pages(1)).toEqual([url]);
  });

  test('the same version says nothing', async () => {
    const { port, stop } = await startServer('native');
    cleanups.push(stop);
    const { run } = cliFor(port);
    expect(await run('start')).toEqual({ out: 'webtty is already running\n', err: '', code: 0 });
    expect(await run('go', 'x')).toMatchObject({ err: '', code: 0 });
    expect(await run('run', 'x')).toMatchObject({ err: '', code: 0 });
  });

  test.each([
    ['no such route, as before 1.13', () => new Response('Not Found', { status: 404 })],
    ['no JSON', () => new Response('<html>')],
    ['no version in it', () => Response.json({ version: 7 })],
    ['a version not found', () => Response.json({ version: 'unknown' })],
    ['what a terminal would obey', () => Response.json({ version: '2\u001b[2J' })],
  ])('a version that cannot be read is not guessed: %s', async (_, reply) => {
    const real = await startServer('native');
    cleanups.push(real.stop);
    const port = front(real.base, (at) => (at === '/api/server/status' ? reply() : undefined));
    const { run } = cliFor(port);
    expect(await run('start')).toEqual({ out: 'webtty is already running\n', err: '', code: 0 });
    expect(await run('go', 'x')).toMatchObject({ err: '', code: 0 });
  });
});
