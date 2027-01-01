// Runs the same terminals, event streams and commands on the server of webtty 2 and the native
// one and compares what every client was sent. The shell is a small script without prompt and
// echo, so the output is the same each time.
import { afterAll, beforeAll, describe, expect, setDefaultTimeout, test } from 'bun:test';
import fs from 'node:fs';
import http from 'node:http';
import path from 'node:path';
import { type Running, ready, sleep, startServer, until } from './servers';
import { Client, create, frame, open, SHELL, sendFrames } from './terminals';

// A busy machine can take seconds to start a program.
setDefaultTimeout(30000);

/** A joining tab's first message and what follows it. */
function replay(tab: Client) {
  const [first, ...rest] = tab.messages;
  const header = JSON.parse(first) as { type: string; parts: number[][] };
  return { header, text: rest.join('') };
}

/** Whether a joining tab has all that its first message announces. */
function isWhole({ messages: [first, ...rest] }: Client): boolean {
  if (!first) return false;
  const { parts } = JSON.parse(first) as { parts: number[][] };
  return rest.join('').length >= parts.reduce((sum, [length]) => sum + length, 0);
}

/** Prints its size each time it changes, and once more at the end: when a line is typed. */
// By the system call, as `stty size` can take longer to start than the smaller size lasts
const SHOW_SIZES = `$| = 1; sub size { my $s = "\\0" x 8;
  ioctl(STDOUT, $^O eq "darwin" ? 0x40087468 : 0x5413, $s); print "<", join(" ", unpack("S2", $s)), ">"; }
$SIG{WINCH} = \\&size; print eval(qq("$ARGV[0]")), "on\\n";
my $b; while (!defined sysread(STDIN, $b, 1)) {} size(); print "end\\n";`;

/**
 * Joins at the size the session has until the program saw the smaller one, which lasts a tenth of
 * a second: on a busy machine a program can wake up after it. Returns the last tab that joined.
 */
async function joinUntilSmaller(s: Running, id: string, tab: Client): Promise<Client> {
  for (let tries = 1; ; tries++) {
    const joined = new Client(s, `/ws/${id}/pty?cols=80&rows=24&flow=1&sizes=1`);
    await until(() => joined.messages.length > 1);
    await until(() => tab.text.includes('<23 80>'), 400);
    if (tab.text.includes('<23 80>') || tries === 10) return joined;
    await joined.close();
  }
}

function alive(pid: number): boolean {
  try {
    return process.kill(pid, 0);
  } catch {
    return false;
  }
}

let count = 0;
/** Writes `data` to a file in both homes and returns the command that prints it. */
function file(s: Running, data: string | Buffer): string {
  const name = `f${count++}`;
  fs.writeFileSync(path.join(s.home, name), data);
  return `cat ${name}\n`;
}

const PNG = Buffer.concat([
  Buffer.from('89504e470d0a1a0a0000000d49484452', 'hex'),
  Buffer.from([0, 0, 0, 40, 0, 0, 0, 30]),
  Buffer.alloc(200, 7),
]).toString('base64');

const QUERIES = [
  '\x1bZ',
  '\x1b[c',
  '\x1b[>0c',
  '\x1b[>q',
  '\x1b[6n',
  '\x1b[?6n',
  '\x1b[?2026$p',
  '\x1b[14t',
  '\x1b[?u',
  '\x1bP$qm\x1b\\',
  '\x1bP+q544e\x1b\\',
  '\x1b]10;?\x07',
  '\x1b]11;?\x1b\\',
  '\x1b]4;1;?\x07',
  '\x1b]21;foreground=?\x07',
  '\x1b]5522;type=read\x07',
];
const PIECES = [
  ...QUERIES,
  'text ',
  'é─😀',
  '\r\n',
  '\x1b[31m',
  '\x1b[0m',
  '\x1b[2J',
  '\x1b[10;20H',
  '\x1b[?1049h',
  '\x1b[?1049l',
  '\x1b[?2004h',
  '\x1b[?2004l',
  '\x1b[?1000;1006h',
  '\x1b[?1003l',
  '\x1b[!p',
  '\x1bc',
  '\x1b',
  '\x1b_',
  '\x18',
  '\x1b\\',
  '\x1b]0;title\x07',
  '\x1b]133;A\x07',
  '\x1b7',
  `\x1b_Ga=T,f=100;${PNG}\x1b\\`,
  '\x1b_Ga=T,f=24,s=4,v=5,m=1;AAAA\x1b\\',
  '\x1b_Gm=1;BBBB\x1b\\',
  '\x1b_Gm=0;CCCC\x1b\\',
  '\x1b_Ga=T,f=32,s=9,v=9,c=3,r=2,C=1;AAAA\x1b\\',
  '\x1b_Ga=q,i=1;AAAA\x1b\\',
  '\x1b_Ga=T,s=10,v=20,x=2,w=5,c=7;AA\x18',
  '\x1b_notgraphics\x1b\\',
  '0123456789'.repeat(5),
];

/** Random output, the same for the same seed; always whole UTF-8 characters. */
function noise(seed: number, bytes: number): string {
  let n = seed;
  const next = (below: number) => {
    n = (Math.imul(n, 1103515245) + 12345) & 0x7fffffff;
    return (n >> 8) % below;
  };
  let out = '';
  while (Buffer.byteLength(out) < bytes) {
    const piece = PIECES[next(PIECES.length)];
    // Sometimes only its start, as a cut-off sequence.
    out += next(8) === 0 ? [...piece].slice(0, next(piece.length)).join('') : piece;
  }
  return out;
}

describe.skipIf(!ready)('the two servers send the same', () => {
  let servers: Running[];
  const config = (shell: string, more: object = {}) =>
    JSON.stringify({ shell, scrollback: 3000, env: { MARK: 'yes' }, ...more });

  beforeAll(async () => {
    const shell = path.join(fs.realpathSync(process.env.TMPDIR || '/tmp'), `shell-${process.pid}`);
    fs.writeFileSync(shell, SHELL, { mode: 0o755 });
    servers = await Promise.all([
      startServer('node', config(shell)),
      startServer('native', config(shell)),
    ]);
  });
  afterAll(() => Promise.all(servers.map((s) => s.stop())));

  /** Runs `scenario` on both servers; what it returns must be equal. */
  async function same<T>(scenario: (s: Running) => Promise<T>): Promise<T> {
    const [node, native] = await Promise.all(servers.map(scenario));
    expect(native).toEqual(node);
    return native;
  }

  test('close codes of sockets without a session or a shell', async () => {
    const codes = await same(async (s) => {
      await create(s, 'no-shell');
      const at = async (p: string) => new Client(s, p).closed();
      return Promise.all([
        at('/ws/none/pty'),
        at('/ws/none/events'),
        at('/ws/no-shell/events'),
        at('/ws/a/b/pty'),
        at('/ws/%E0%A4/pty'),
        at('/ws/%E0%A4/events'),
        at('/ws/none'),
        at('/'),
      ]);
    });
    expect(codes[0]).toEqual([4001, 'session deleted']);
  });

  test('the banner, output, input and sizes of one tab', async () => {
    await same(async (s) => {
      const tab = await open(s, 'one', 'cols=90&rows=30');
      tab.ws.send('stty size; echo $MARK $TERM $COLORTERM "$PORT."; pwd | wc -l\n');
      await tab.has('.\n');
      for (const size of [
        { cols: 100, rows: 40 },
        { cols: 0, rows: 0 },
        { cols: 5000, rows: 9999 },
        { cols: -4, rows: 2.9 },
        { cols: '70', rows: '20' },
        { cols: 'x' },
      ]) {
        tab.ws.send(JSON.stringify({ type: 'resize', ...size }));
        tab.ws.send(`stty size; echo "<${JSON.stringify(size).length}>"\n`);
        await tab.has(`<${JSON.stringify(size).length}>`);
      }
      // What is not a control message is typed, a binary frame as well.
      for (const line of ['{ echo braces; }', '{"type":"other"}', '{"type"'])
        tab.ws.send(`${line}\n`);
      tab.ws.send(Buffer.from('echo bin-é😀\n'));
      await tab.has('bin-é😀');
      const text = tab.text.replace(/.*: (command )?not found.*\n/g, '');
      await tab.close();
      return text.replace(/shell-\d+[^\n]*/g, 'E').replace(/^.*E\n/gm, '');
    });
  });

  test('a large paste and a fragmented message arrive whole', async () => {
    await same(async (s) => {
      const tab = await open(s, 'paste');
      tab.ws.send('stty raw; echo raw; head -c 200000 | cksum; stty sane -echo -opost\n');
      await tab.has('raw');
      const data = Buffer.from('0123456789é'.repeat(20000)).subarray(0, 200000);
      const end = await sendFrames(s, '/ws/paste/pty?cols=80&rows=24', [
        frame(0x02, data.subarray(0, 50001)),
        frame(0x00, data.subarray(50001, 90000)),
        frame(0x80, data.subarray(90000)),
      ]);
      await tab.has(' 200000');
      end();
      const text = tab.text;
      await tab.close();
      return text;
    });
  });

  test.each([1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11, 12])(
    'random output: live, filtered for a second tab, and replayed (seed %i)',
    async (seed) => {
      await same(async (s) => {
        const id = `noise${seed}`;
        const first = await open(s, id);
        const second = new Client(s, `/ws/${id}/pty?cols=80&rows=24&flow=1&sizes=1`);
        const old = new Client(s, `/ws/${id}/pty?cols=80&rows=24`);
        await second.has('READY');
        await old.has('READY');
        const seen: unknown[] = [];
        for (let step = 0; step < 6; step++) {
          const data = noise(seed * 100 + step, 700);
          const answering = step % 2 ? first : second;
          answering.ws.send(file(s, data));
          // The mark ends whatever the noise left open.
          answering.ws.send(`printf '\\030\\033\\\\<${step}>'\n`);
          await Promise.all([first, second, old].map((c) => c.has(`<${step}>`)));
          if (step === 3) {
            answering.ws.send(JSON.stringify({ type: 'resize', cols: 70 + step, rows: 30 }));
            answering.ws.send(`stty size; printf '|${step}|'\n`);
            await first.has(`|${step}|`);
          }
          const later = new Client(s, `/ws/${id}/pty?cols=80&rows=24&flow=1&sizes=1`);
          await until(() => isWhole(later));
          seen.push(replay(later));
          await later.close();
        }
        seen.push(first.text.slice(first.messages[0].length), replay(second).text, old.text);
        await Promise.all([first, second, old].map((c) => c.close()));
        return seen;
      });
    },
    20000,
  );

  test('queries that no tab was sent wait for the next one', async () => {
    const got = await same(async (s) => {
      const tab = await open(s, 'wait');
      tab.ws.send('sleep 0.3; printf "\\033[6nasked\\033[c"; echo; echo done; : > asked\n');
      await tab.close();
      await until(() => fs.existsSync(path.join(s.home, 'asked')));
      // The server reads it a moment after it is written
      await sleep(200);
      const a = new Client(s, '/ws/wait/pty?flow=1&sizes=1');
      await a.has('done');
      const b = new Client(s, '/ws/wait/pty?flow=1&sizes=1');
      await b.has('done');
      const all = [replay(a), replay(b)];
      await Promise.all([a.close(), b.close()]);
      return all;
    });
    expect(got[0].text).toContain('\x1b[6nasked\x1b[c');
    expect(got[1].text).not.toContain('\x1b[6n');
  });

  test('a full-screen program is made to redraw when a tab joins at the same size', async () => {
    const sizes = await same(async (s) => {
      const tab = await open(s, 'full');
      fs.writeFileSync(
        path.join(s.home, 'full.pl'),
        // By the system call, as `stty size` can take longer to start than the smaller size lasts
        `$| = 1; $SIG{WINCH} = sub { my $s = "\\0" x 8;
  ioctl(STDOUT, $^O eq "darwin" ? 0x40087468 : 0x5413, $s); print "<", join(" ", unpack("S2", $s)), ">"; };
print "\\e[?1049hon\\n"; select(undef, undef, undef, 0.1) for 1..50;`,
      );
      tab.ws.send('perl full.pl\n');
      await tab.has('on\n');
      const joined = await joinUntilSmaller(s, 'full', tab);
      const text = () => tab.text.slice(tab.text.indexOf('<23 80>'));
      await until(() => text().includes('<24 80>'));
      await Promise.all([tab.close(), joined.close()]);
      return text().match(/<[^>]*>/g);
    });
    expect(sizes).toEqual(['<23 80>', '<24 80>']);
  });

  test('a tab that joins elsewhere, or is resized meanwhile, leaves its size', async () => {
    const sizes = await same(async (s) => {
      fs.writeFileSync(path.join(s.home, 'sizes.pl'), SHOW_SIZES);
      const all: unknown[] = [];
      for (const [id, screen, cols, then] of [
        ['size-prompt', '', 80, 0],
        ['size-other', '\\e[?1049h', 100, 0],
        ['size-moved', '\\e[?1049h', 80, 120],
      ] as const) {
        const tab = await open(s, id);
        tab.ws.send(`perl sizes.pl '${screen}'\n`);
        await tab.has('on\n');
        const joined = then
          ? await joinUntilSmaller(s, id, tab)
          : new Client(s, `/ws/${id}/pty?cols=${cols}&rows=24&flow=1&sizes=1`);
        await until(() => joined.messages.length > 1);
        if (then) {
          joined.ws.send(JSON.stringify({ type: 'resize', cols: then, rows: 30 }));
        }
        // Longer than the smaller size lasts
        await sleep(300);
        joined.ws.send('\n');
        await tab.has('end');
        const seen = tab.text.match(/<[^>]*>/g);
        all.push([id, then ? seen?.at(-1) : seen]);
        await Promise.all([tab.close(), joined.close()]);
      }
      // A shell that ends while its size is the smaller one takes nothing else with it
      const tab = await open(s, 'size-ended');
      tab.ws.send("exec perl sizes.pl '\\e[?1049h'\n");
      await tab.has('on\n');
      const joined = await joinUntilSmaller(s, 'size-ended', tab);
      tab.ws.send('\n');
      const ended = [await tab.closed(), await joined.closed()];
      await sleep(150);
      all.push(ended, (await fetch(`${s.base}/api/server/status`)).status);
      return all;
    });
    expect(sizes).toEqual([
      ['size-prompt', ['<24 80>']],
      ['size-other', ['<24 100>', '<24 100>']],
      ['size-moved', '<30 120>'],
      Array(2).fill([4001, 'shell exited']),
      200,
    ]);
  });

  test('characters of several bytes stay whole, however the output is read', async () => {
    const got = await same(async (s) => {
      const tab = await open(s, 'bytes');
      const from = tab.text.length;
      // One byte first, so that a block of the program ends inside a character
      tab.ws.send(file(s, `x${'─'.repeat(100_000)}😀END`));
      await tab.has('END');
      const text = tab.text.slice(from);
      await tab.close();
      return [text.split('─').length - 1, text.includes('\uFFFD'), text.endsWith('😀END')];
    });
    expect(got).toEqual([100_000, false, true]);
  });

  test.each(['deleted', 'stopped'])(
    'a session that is %s ends its shell, the program in it, and its clients',
    async (how) => {
      const got = await same(async (running) => {
        const config = fs.readFileSync(
          path.join(running.home, '.config/webtty/config.json'),
          'utf8',
        );
        const s = how === 'stopped' ? await startServer(running.name, config) : running;
        const tab = await open(s, 'end');
        const sub = new Client(s, '/ws/end/events');
        await until(() => sub.ws.readyState === WebSocket.OPEN);
        // The program does not listen to the signal that asks it to end
        tab.ws.send(`sh -c 'trap "" TERM; echo "pids $PPID $$."; while :; do sleep 0.1; done'\n`);
        await tab.has('.\n');
        const pids = (tab.text.match(/pids (\d+) (\d+)\./) ?? []).slice(1).map(Number);
        const [method, target] =
          how === 'stopped' ? ['POST', '/api/server/stop'] : ['DELETE', '/api/sessions/end'];
        const { status } = await fetch(`${s.base}${target}`, { method });
        const codes = [await tab.closed(), await sub.closed()];
        const left = () => pids.filter(alive);
        await until(() => left().length === 0);
        const result = [pids.length, status, codes, left().length];
        for (const pid of left()) process.kill(pid, 'SIGKILL');
        if (s !== running) await s.stop();
        return result;
      });
      const [, status, codes, left] = got;
      expect([status, left]).toEqual([how === 'stopped' ? 200 : 204, 0]);
      const end = how === 'stopped' ? [1001, 'server stopped'] : [4001, 'session deleted'];
      expect(codes).toEqual([end, end]);
    },
  );

  test('events: publish reaches the subscribers, and the shell exit closes them', async () => {
    await same(async (s) => {
      const tab = await open(s, 'events');
      const subs = [new Client(s, '/ws/events/events'), new Client(s, '/ws/events/events')];
      await until(() => subs.every((c) => c.ws.readyState === WebSocket.OPEN));
      await sleep(30);
      const statuses: number[] = [];
      for (const body of [
        '{"a":1}\r\n\n not json\n{"b":2}\n\r\n{"c":3}\r',
        '{"a":1}\n{"b":',
        `{"big":"${'x'.repeat(70 * 1024)}"}`,
        `{"fits":"${'é'.repeat(30 * 1024)}"}`,
        ' {"spaces": [1, 2] } \n"string"\n12\nnull\n',
        '',
      ]) {
        const res = await fetch(`${s.base}/s/events/publish`, {
          method: 'POST',
          headers: { 'content-type': 'application/json' },
          body,
        });
        statuses.push(res.status);
      }
      await until(() => subs.every((c) => c.text.includes('null')));
      const got = subs.map((c) => c.messages);
      tab.ws.send('exit\n');
      const codes = await Promise.all([tab.closed(), ...subs.map((c) => c.closed())]);
      return { statuses, got, codes };
    });
  });

  test('publish sends each line as it arrives', async () => {
    await same(async (s) => {
      const tab = await open(s, 'live-events');
      const sub = new Client(s, '/ws/live-events/events');
      await until(() => sub.ws.readyState === WebSocket.OPEN);
      await sleep(30);
      const steps: unknown[] = [];
      let status = 0;
      const req = http.request(`${s.base}/s/live-events/publish`, {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
      });
      const done = new Promise<void>((resolve) => {
        req.on('response', (res) => {
          status = res.statusCode ?? 0;
          res.resume();
          resolve();
        });
      });
      req.write('{"first":1}\n{"sec');
      await until(() => sub.messages.length === 1);
      steps.push(status, [...sub.messages]);
      req.end('ond":2}');
      await done;
      await until(() => sub.messages.length === 2);
      steps.push(status, [...sub.messages]);
      await Promise.all([tab.close(), sub.close()]);
      return steps;
    });
  });

  test('execute: streams, exit codes, environment and failures', async () => {
    await same(async (s) => {
      const tab = await open(s, 'run');
      fs.writeFileSync(path.join(s.home, 'not-executable'), 'x');
      const run = async (body: unknown) => {
        const res = await fetch(`${s.base}/s/run/execute`, {
          method: 'POST',
          headers: { 'content-type': 'application/json' },
          body: typeof body === 'string' ? body : JSON.stringify(body),
        }).catch(() => null);
        if (!res) return 'dropped';
        // Pieces may be cut differently: join what one stream sent.
        const text = (await res.text()).replaceAll(s.home, 'HOME');
        const all = { stdout: '', stderr: '' };
        const rest: unknown[] = [];
        if (res.status !== 200)
          return [res.status, text.replace(/spawn error: .*/s, 'spawn error')];
        for (const line of text.trim().split('\n')) {
          const m = JSON.parse(line);
          if (m.stream) all[m.stream as 'stdout'] += m.data;
          else rest.push(m);
        }
        return [res.status, res.headers.get('content-type'), all, rest];
      };
      const sh = (code: string, stdin?: string) => ({ cmd: 'sh', args: ['-c', code], stdin });
      const results = [];
      for (const body of [
        sh('cat; echo err >&2; exit 3', 'in é😀'),
        sh('pwd; echo "$MARK:$PORT"'),
        sh('kill -9 $$'),
        sh('kill -TERM $$'),
        sh('seq 1 30000; echo é─😀'),
        sh('printf "\\377\\303"'),
        sh('cat', 'x'.repeat(50000)),
        sh('cat; echo its input ends'),
        sh('exit 255'),
        sh('sleep 0.2 & echo now'),
        { cmd: 'no-such-command', args: [] },
        { cmd: './not-executable', args: [] },
        { cmd: 'a\0b', args: [] },
        { cmd: 'echo', args: ['a\0b'] },
        { cmd: '', args: [] },
        { cmd: 'ls' },
        { cmd: 'ls', args: [1] },
        { cmd: 'echo', args: ['', ' ', '"'], stdin: 5 },
        '[]',
        'null',
        '{bad',
        'x'.repeat(70 * 1024),
      ])
        results.push(await run(body));
      await tab.close();
      return results;
    });
  }, 20000);

  test('a command ends when its client goes away', async () => {
    await same(async (s) => {
      const tab = await open(s, 'gone');
      const body = JSON.stringify({ cmd: 'sh', args: ['-c', 'echo $$; exec sleep 30'] });
      const client = new AbortController();
      const reply = await fetch(`${s.base}/s/gone/execute`, {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body,
        signal: client.signal,
      });
      const first = await reply.body?.getReader().read();
      const pid = Number(JSON.parse(new TextDecoder().decode(first?.value).split('\n')[0]).data);
      client.abort();
      await until(() => !alive(pid));
      const left = alive(pid);
      if (left) process.kill(pid, 'SIGKILL');
      await tab.close();
      return left;
    });
  });

  test('/p/:pid finds the session of a shell', async () => {
    await same(async (s) => {
      const tab = await open(s, 'by-pid');
      type Info = { pid: number; connected: boolean };
      const info = (await (await fetch(`${s.base}/api/sessions/by-pid`)).json()) as Info;
      expect(info.connected).toBe(true);
      const at = async (p: unknown) => {
        const r = await fetch(`${s.base}/p/${p}`, { redirect: 'manual' });
        return [r.status, r.headers.get('location')];
      };
      const all = [await at(info.pid), await at(`0${info.pid}`), await at(1), await at('x')];
      tab.ws.send('exit\n');
      await tab.closed();
      return [...all, await at(info.pid)];
    });
  });

  test('a tab that falls far behind is closed, the others go on', async () => {
    const got = await same(async (s) => {
      const tab = await open(s, 'behind');
      const stuck = new Client(s, '/ws/behind/pty?flow=1&sizes=1', false);
      await stuck.has('READY');
      tab.ws.send('yes 0123456789 | head -c 24000000; echo; echo DONE\n');
      await tab.has('DONE\n', 90000);
      const result = [await stuck.closed(), tab.code];
      await tab.close();
      return result;
    });
    expect(got[0]).toEqual([4003, expect.any(String)]);
  }, 120_000);

  test('the last output of a shell arrives before the close', async () => {
    await same(async (s) => {
      const tab = await open(s, 'last');
      tab.ws.send('seq 1 20000; exit 5\n');
      const code = await tab.closed();
      return [code, tab.text.slice(tab.messages[0].length).length, tab.text.endsWith('20000\n')];
    });
  });
});

describe.skipIf(!ready)('prompt marks', () => {
  test.each([
    ['/bin/zsh', 'detect'],
    ['/bin/zsh', 'none'],
    ['/bin/bash', 'detect'],
    ['/bin/bash', 'none'],
  ])(
    '%s with shellIntegration %s',
    async (shell, shellIntegration) => {
      if (!fs.existsSync(shell)) return;
      const config = JSON.stringify({ shell, shellIntegration });
      const marks = await Promise.all(
        (['node', 'native'] as const).map(async (name) => {
          const s = await startServer(name, config);
          fs.writeFileSync(
            path.join(s.home, shell.endsWith('zsh') ? '.zshrc' : '.bashrc'),
            'MINE=rc\n',
          );
          await create(s, 'keep');
          await create(s, 'm');
          const tab = new Client(s, '/ws/m/pty?flow=1');
          await tab.has('help');
          // Each line says when it has run; the next prompt is there a moment later
          const lines = [
            'echo ran$((1))',
            'echo "<$MINE>"; echo ran$((2))',
            '(echo ran$((3)); exit 1)',
            '\recho ran$((4))',
          ];
          for (const [i, line] of lines.entries()) {
            tab.ws.send(`${line}\r`);
            await tab.has(`ran${i + 1}`);
            await sleep(100);
          }
          const ran = tab.text.slice(0, tab.text.indexOf('ran4'));
          const found = ran.match(/\]133;[A-Z][;\w=]*|<rc>/g) ?? [];
          await tab.close();
          await s.stop();
          return found;
        }),
      );
      expect(marks[1]).toEqual(marks[0]);
      expect(marks[1]).toContain('<rc>');
      expect(marks[1].length > 5).toBe(shellIntegration === 'detect');
    },
    15000,
  );
});

describe.skipIf(!ready)('only the native server', () => {
  test('notices a shell that ends while a background job keeps the terminal open', async () => {
    const s = await startServer('native', JSON.stringify({ shell: '/bin/sh' }));
    await create(s, 'keep');
    await create(s, 'bg');
    const tab = new Client(s, '/ws/bg/pty?flow=1');
    await tab.has('help');
    // The job outlives the shell and holds the terminal.
    tab.ws.send("trap '' HUP; sleep 3 & exit\n");
    const from = Date.now();
    expect(await tab.closed()).toEqual([4001, 'shell exited']);
    expect(Date.now() - from).toBeLessThan(1500);
    expect((await fetch(`${s.base}/api/sessions/bg`)).status).toBe(404);
    await s.stop();
  });

  test('kills the shell of a deleted session that does not hang up', async () => {
    const s = await startServer('native', JSON.stringify({ shell: '/bin/sh' }));
    await create(s, 'keep');
    await create(s, 'stubborn');
    const tab = new Client(s, '/ws/stubborn/pty?flow=1');
    await tab.has('help');
    tab.ws.send(`trap '' HUP; echo "pid $$."\n`);
    await until(() => /pid \d+\./.test(tab.text));
    const pid = Number(tab.text.match(/pid (\d+)\./)?.[1]);
    await fetch(`${s.base}/api/sessions/stubborn`, { method: 'DELETE' });
    expect(await tab.closed()).toEqual([4001, 'session deleted']);
    expect(alive(pid)).toBe(true);
    // After five seconds, but a machine that sleeps in between makes it longer
    await until(() => !alive(pid), 40_000);
    expect(alive(pid)).toBe(false);
    await s.stop();
  }, 60_000);
});
