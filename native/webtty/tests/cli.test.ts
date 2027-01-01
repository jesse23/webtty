// Runs the same command lines through the CLI of webtty 2 and the native one, each with its own
// HOME and server, and compares what they print and their exit codes.
import { afterAll, beforeAll, describe, expect, setDefaultTimeout, test } from 'bun:test';
import fs from 'node:fs';
import path from 'node:path';
import {
  freePort,
  NATIVE,
  NODE_CLI,
  type Running,
  ready,
  startServer,
  tempHome,
  until,
  VERSION,
} from './servers';

// A busy machine can take seconds to start a program.
setDefaultTimeout(30000);

const CLIS = { node: ['node', NODE_CLI], native: [NATIVE] };
type Name = keyof typeof CLIS;

interface Result {
  out: string;
  err: string;
  code: number;
}

interface Setup {
  name: Name;
  home: string;
  port: number;
}

async function cli(
  s: Setup,
  args: string[],
  env: Record<string, string | undefined> = {},
): Promise<Result> {
  const p = Bun.spawn([...CLIS[s.name], ...args], {
    cwd: s.home,
    env: { ...process.env, HOME: s.home, SHELL: '/bin/sh', WEBTTY_NO_OPEN: '1', ...env },
    stdin: 'ignore',
    stdout: 'pipe',
    stderr: 'pipe',
  });
  const [out, err] = await Promise.all([
    new Response(p.stdout).text(),
    new Response(p.stderr).text(),
  ]);
  const code = await p.exited;
  const same = (t: string) =>
    t
      .replaceAll(String(s.port), 'PORT')
      .replaceAll(s.home, 'HOME')
      .replaceAll(VERSION[s.name], 'VERSION')
      .replace(/\d+\/\d+\/\d{4}, \d+:\d\d:\d\d [AP]M/g, 'TIME')
      // The one line of the help that only the native program has.
      .replace(/^ {2}--licenses .*\n/m, '');
  return { out: same(out), err: same(err), code };
}

async function setup(name: Name, config: object = {}): Promise<Setup> {
  const port = await freePort();
  return { name, port, home: tempHome(JSON.stringify({ port, ...config })) };
}

const both = (config?: object) => Promise.all([setup('node', config), setup('native', config)]);

/** Runs the lines one after another with each CLI; every result must be the same. */
async function same(pair: Setup[], lines: string[][], env?: Record<string, string>) {
  const [node, native] = await Promise.all(
    pair.map(async (s) => {
      const all: [string, Result][] = [];
      for (const line of lines) all.push([line.join(' '), await cli(s, line, env)]);
      return all;
    }),
  );
  expect(native).toEqual(node);
  return native.map(([, r]) => r);
}

const stop = (pair: Setup[]) =>
  Promise.all(
    pair.map(async (s) => {
      await cli(s, ['stop']);
      fs.rmSync(s.home, { recursive: true, force: true });
    }),
  );

describe.skipIf(!ready)('the native CLI prints what webtty 2 prints', () => {
  test('without a server', async () => {
    const pair = await both();
    await same(pair, [
      ['help'],
      ['--help'],
      ['-h'],
      ['-v'],
      ['--version'],
      ['nope'],
      ['nope', 'x'],
      ['ls'],
      ['list', 'x'],
      ['rm'],
      ['rm', 'x'],
      ['remove', 'x'],
      ['mv'],
      ['mv', 'x'],
      ['mv', 'x', 'y'],
      ['move', 'x', 'y'],
      ['stop'],
      ['run'],
      ['run', 'x', 'ls'],
      ['key'],
    ]);
    await stop(pair);
  }, 30000);

  test('sessions from start to stop', async () => {
    const pair = await both();
    await same(pair, [
      ['start'],
      ['start'],
      ['ls'],
      ['go', 'a b'],
      ['a', 'two'],
      ['attach', 'two'],
      ['a', 'two'],
      ['open', 'two'],
      ['open', 'ünï'],
      ['go', 'bad/id'],
      ['go', '..'],
      [],
      ['ls'],
      ['ls', 'tw'],
      ['ls', 'none'],
      ['mv', 'two', 'three'],
      ['rename', 'three', 'main'],
      ['rename', 'three', 'x/y'],
      ['mv', 'nope', 'other'],
      ['run', 'two', 'ls'],
      ['run', 'three', 'ls'],
      ['rm', 'nope'],
      ['rm', 'three'],
      ['rm', 'a b'],
      ['rm', 'ünï'],
      ['rm', 'main'],
      ['ls'],
      ['stop'],
    ]);
    await stop(pair);
  }, 90_000);

  test('run: the shell, a command, its streams and its exit code', async () => {
    const pair = await both();
    for (const s of pair) fs.mkdirSync(path.join(s.home, 'sub'));
    const results = await same(pair, [
      ['go', 'd', '--dir', 'sub'],
      ['run', 'd'],
      ['run', 'd', 'pwd'],
      ['run', 'd', 'sh', '-c', 'echo out; sleep 0.1; echo err >&2; exit 7'],
      ['run', 'd', 'echo', '--dir', '-v', 'a  b', '"', 'ü'],
      ['run', 'd', 'no-such-command'],
      ['run', 'd', 'sh', '-c', 'kill -9 $$'],
      ['run', 'd', 'sh', '-c', 'i=0; while [ $i -lt 3000 ]; do echo line $i; i=$((i+1)); done'],
      ['run', '--dir', 'sub', 'e'],
      ['run', 'e', 'pwd'],
    ]);
    expect(results[2].out).toBe('HOME/sub\n');
    expect(results[3]).toEqual({ out: 'out\n', err: 'err\n', code: 7 });
    await stop(pair);
  }, 30000);

  test.each(['0.0.0.0', '::', 'localhost'])(
    'the printed URL for host %s',
    async (host) => {
      const pair = await both({ host });
      await same(pair, [['go', 'x'], ['ls'], ['stop']]);
      await stop(pair);
    },
    20000,
  );

  test('go opens the browser with the URL, unless told not to', async () => {
    const pair = await both();
    const opened = await Promise.all(
      pair.map(async (s) => {
        // A stand-in found first in PATH, so no browser opens.
        const bin = path.join(s.home, 'bin');
        fs.mkdirSync(bin);
        for (const name of ['open', 'xdg-open'])
          fs.writeFileSync(path.join(bin, name), '#!/bin/sh\necho "$@" >> "$HOME/opened"\n', {
            mode: 0o755,
          });
        const PATH = `${bin}:${process.env.PATH}`;
        await cli(s, ['go', 'no'], { PATH, WEBTTY_NO_OPEN: '1', NODE_ENV: '' });
        await cli(s, ['go', 'test'], { PATH, WEBTTY_NO_OPEN: '', NODE_ENV: 'test' });
        // Last, so that by then the others would have opened one
        await cli(s, ['go', 'x'], { PATH, WEBTTY_NO_OPEN: '', NODE_ENV: '' });
        const log = path.join(s.home, 'opened');
        await until(() => fs.existsSync(log) && fs.readFileSync(log, 'utf8').includes('/s/x\n'));
        return fs.readFileSync(log, 'utf8').replaceAll(`${s.port}`, 'PORT');
      }),
    );
    expect(opened).toEqual(Array(2).fill('http://127.0.0.1:PORT/s/x\n'));
    await stop(pair);
  }, 20000);

  test('config creates the file and runs the editor on it', async () => {
    const pair = await both();
    for (const s of pair) {
      fs.rmSync(path.join(s.home, '.config'), { recursive: true });
      const editor = path.join(s.home, 'my editor');
      fs.writeFileSync(editor, '#!/bin/sh\necho "edit $1"; cat "$1"; exit 3\n', { mode: 0o755 });
      fs.mkdirSync(path.join(s.home, 'bin'));
      fs.copyFileSync(editor, path.join(s.home, 'bin/vi'));
    }
    const run = (env: (s: Setup) => Record<string, string | undefined>) =>
      Promise.all(pair.map((s) => cli(s, ['config'], env(s))));
    for (const env of [
      (s: Setup) => ({ VISUAL: path.join(s.home, 'my editor'), EDITOR: 'false' }),
      (s: Setup) => ({ VISUAL: 'no-such-editor', EDITOR: path.join(s.home, 'my editor') }),
      (s: Setup) => ({ VISUAL: undefined, EDITOR: path.join(s.home, 'my editor') }),
      (s: Setup) => ({
        VISUAL: undefined,
        EDITOR: undefined,
        PATH: `${path.join(s.home, 'bin')}:${process.env.PATH}`,
      }),
    ]) {
      const [node, native] = await run(env);
      expect(native).toEqual(node);
      const isMissing = env(pair[0]).VISUAL === 'no-such-editor';
      expect(native.out).toBe(isMissing ? '' : 'edit HOME/.config/webtty/config.json\n{}\n');
    }
    await stop(pair);
  }, 20000);

  test('a broken config is named by every command that needs it', async () => {
    // webtty 2 reports some of these as "webtty is not running".
    const s = await setup('native');
    fs.writeFileSync(path.join(s.home, '.config/webtty/config.json'), '{"a":');
    for (const line of [['ls'], ['start'], ['stop'], ['go'], ['run', 'x', 'ls'], ['rm', 'x']]) {
      const { out, err, code } = await cli(s, line);
      expect([line, code, out]).toEqual([line, 1, '']);
      expect(err).toContain('config.json');
    }
    fs.rmSync(s.home, { recursive: true, force: true });
  }, 20000);

  test('a started server never starts another one', async () => {
    // With the mark the CLI gives the server, no command line starts a process.
    const s = await setup('native');
    for (const line of [['start'], ['go'], [], ['run', 'x']]) {
      const { err, code } = await cli(s, line, { WEBTTY_SERVER: '1' });
      expect([line, code, err]).toEqual([line, 1, 'webtty: a server does not start another one\n']);
    }
    expect((await cli(s, ['ls'])).out).toBe('webtty is not running\n');
    // A shell of that server does not have the mark, so webtty works in it.
    await cli(s, ['start']);
    await cli(s, ['run', 'x']);
    const shell = await cli(s, ['run', 'x', 'sh', '-c', 'echo "[$WEBTTY_SERVER$PORT]"']);
    expect(shell.out).toBe('[]\n');
    await stop([s]);
  }, 20000);

  test('a started server keeps none of the files its caller had open', async () => {
    const pair = await both();
    const ended = await Promise.all(
      pair.map(async (s) => {
        // `cat` ends once every process has closed the pipe, which the server is given as 3 and 9.
        const script = '{ "$@" start >/dev/null 2>&1; } 3>&1 9>&1 | cat';
        const p = Bun.spawn(['/bin/sh', '-c', script, 'sh', ...CLIS[s.name]], {
          env: { ...process.env, HOME: s.home },
          stdin: 'ignore',
          stdout: 'ignore',
        });
        return Promise.race([p.exited.then(() => 'ended'), Bun.sleep(4000).then(() => 'hangs')]);
      }),
    );
    await stop(pair);
    expect(ended).toEqual(['ended', 'ended']);
  }, 20000);

  test('a program that cannot start is named, also with 0, 1 and 2 closed', async () => {
    const s = await setup('native');
    await cli(s, ['go', 'x']);
    const env = { HOME: s.home, PATH: s.home, WEBTTY_NO_OPEN: '', NODE_ENV: '' };
    expect((await cli(s, ['go', 'x'], env)).err).toContain('ENOENT');
    const closed = Bun.spawn(['/bin/sh', '-c', '"$0" go x <&- >&- 2>&-', NATIVE], { env });
    expect(await closed.exited).toBe(1);
    await stop([s]);
  }, 20000);

  test('--licenses prints the licences of all that is in the program', async () => {
    const s = await setup('native');
    const { out, code } = await cli(s, ['--licenses']);
    expect(code).toBe(0);
    // webtty, Blood and what it took over, and the client's.
    for (const text of [
      'webtty contributors',
      'Anomaly',
      'Unicode, Inc.',
      'Zverovich',
      'Junekey Jeon',
      'Coder',
    ])
      expect(out).toContain(text);
    expect(Bun.spawnSync([NATIVE, 'help']).stdout.toString()).toContain('\n  --licenses ');
    fs.rmSync(s.home, { recursive: true, force: true });
  });

  test('logs writes the server log', async () => {
    const pair = await both({ logs: true });
    await same(pair, [['start'], ['stop'], ['start'], ['stop']]);
    for (const s of pair) {
      const log = fs.readFileSync(path.join(s.home, '.config/webtty/server.log'), 'utf8');
      // The second start adds to what the first one wrote
      expect(log.split(`listening on http://127.0.0.1:${s.port}`)).toHaveLength(3);
    }
    await stop(pair);
  }, 20000);

  test('key shows each combination and leaves the terminal as it was', async () => {
    const [node, native] = await Promise.all(
      (['node', 'native'] as Name[]).map(async (name) => {
        const s = await setup(name);
        let text = '';
        const p = Bun.spawn(
          [
            '/bin/sh',
            '-c',
            'before=$(stty -g); "$@"; echo "code $?"; [ "$(stty -g)" = "$before" ] && echo restored',
            'sh',
            ...CLIS[name],
            'key',
          ],
          {
            env: { ...process.env, HOME: s.home },
            terminal: {
              data: (_t, d) => {
                text += Buffer.from(d).toString();
              },
            },
          },
        );
        await until(() => text.includes('─'));
        for (const keys of [
          'a',
          '\x1b[1;5A',
          '\x01',
          '\r',
          '\t',
          '"',
          '\\',
          ' ',
          '\x7f',
          'é',
          'qq',
        ]) {
          // Keys that come together are shown as one, so each waits for the line of the one before
          const shown = text.split('→').length;
          p.terminal?.write(keys);
          await until(() => text.split('→').length > shown);
        }
        p.terminal?.write('q');
        await p.exited;
        await until(() => text.includes('restored'));
        fs.rmSync(s.home, { recursive: true, force: true });
        return text;
      }),
    );
    expect(native).toContain('code 0\r\nrestored');
    expect(native).toBe(node);
  }, 20000);

  test.each(['SIGINT', 'SIGTERM', 'SIGHUP'] as const)(
    'key gives the terminal back on %s',
    async (signal) => {
      const s = await setup('native');
      let text = '';
      const script = `before=$(stty -g); sh -c 'echo "pid $$."; exec "$0" key' "$0"
echo "code $?"; [ "$(stty -g)" = "$before" ] && echo restored`;
      const p = Bun.spawn(['/bin/sh', '-c', script, NATIVE], {
        env: { ...process.env, HOME: s.home },
        terminal: {
          data: (_t, d) => {
            text += Buffer.from(d).toString();
          },
        },
      });
      await until(() => text.includes('─'));
      process.kill(Number(text.match(/pid (\d+)\./)?.[1]), signal);
      await p.exited;
      await until(() => text.includes('restored'));
      fs.rmSync(s.home, { recursive: true, force: true });
      expect(text).toContain('code 0\r\nrestored');
    },
  );
});

describe.skipIf(!ready)('each CLI works with the other server', () => {
  const servers: Partial<Record<Name, Running>> = {};
  beforeAll(async () => {
    [servers.node, servers.native] = await Promise.all([
      startServer('node'),
      startServer('native'),
    ]);
  });
  afterAll(() => Promise.all(Object.values(servers).map((s) => s?.stop())));

  test.each([
    ['native', 'node'],
    ['node', 'native'],
  ] as [Name, Name][])(
    '%s CLI, %s server',
    async (name, other) => {
      const port = servers[other]?.port ?? 0;
      const s = { name, port, home: tempHome(JSON.stringify({ port })) };
      expect((await cli(s, ['run', 'x'])).out).toBe('http://127.0.0.1:PORT/s/x\n');
      expect(await cli(s, ['run', 'x', 'sh', '-c', 'echo hi; exit 4'])).toEqual({
        out: 'hi\n',
        err: '',
        code: 4,
      });
      expect((await cli(s, ['ls'])).out).toBe('id\t\t\tconnected\tcreated\nx\t\t\tfalse\t\tTIME\n');
      expect((await cli(s, ['mv', 'x', 'y'])).out).toBe('renamed x → y\n');
      expect((await cli(s, ['rm', 'y'])).out).toContain('removed y');
      fs.rmSync(s.home, { recursive: true, force: true });
    },
    20000,
  );
});
