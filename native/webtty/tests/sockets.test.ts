// Runs the same terminals, event streams and commands on the server of webtty 2 and the native
// one and compares what every client was sent. The shell is a small script without prompt and
// echo, so the output is the same each time.
import { afterAll, beforeAll, describe, expect, setDefaultTimeout, test } from 'bun:test';
import fs from 'node:fs';
import http from 'node:http';
import path from 'node:path';
import { WebSocket } from 'ws';
import { type Running, ready, sleep, startServer, until } from './servers';

// A busy machine can take seconds to start a program.
setDefaultTimeout(30000);

const SHELL = `#!/bin/sh
stty -echo -opost
printf 'READY'
while IFS= read -r line; do eval "$line"; done
`;

class Client {
  ws: WebSocket;
  text = '';
  messages: string[] = [];
  code = 0;
  reason = '';
  acks: boolean;

  constructor(s: Running, pathAndQuery: string, acks = pathAndQuery.includes('flow=1')) {
    this.acks = acks;
    this.ws = new WebSocket(`ws://127.0.0.1:${s.port}${pathAndQuery}`);
    let chars = 0;
    this.ws.on('message', (d) => {
      const t = d.toString();
      this.messages.push(t);
      this.text += t;
      chars += t.length;
      if (this.acks) this.ws.send(JSON.stringify({ type: 'ack', chars }));
    });
    this.ws.on('close', (code, reason) => {
      this.code = code;
      this.reason = reason.toString();
    });
    this.ws.on('error', () => {
      if (!this.code) this.code = -1;
    });
  }

  async has(part: string, ms = 5000) {
    await until(() => this.text.includes(part) || this.code !== 0, ms);
    if (!this.text.includes(part))
      throw new Error(`no ${JSON.stringify(part)} in ${JSON.stringify(this.text.slice(-500))}`);
  }

  async closed(ms = 5000) {
    await until(() => this.code !== 0, ms);
    return [this.code, this.reason];
  }

  close() {
    this.ws.close();
    return this.closed();
  }
}

const create = (s: Running, id: string) =>
  fetch(`${s.base}/api/sessions`, { method: 'POST', body: JSON.stringify({ id }) });

/** A session with its first tab, once the shell is ready. */
async function open(s: Running, id: string, query = 'cols=80&rows=24&flow=1&sizes=1') {
  await create(s, id);
  const tab = new Client(s, `/ws/${id}/pty?${query}`);
  await tab.has('READY');
  return tab;
}

/** The newline the server types may be echoed before the shell turns echo off. */
const settled = (text: string) => text.replace(/[\r\n]*READY/, 'READY');

/** A joining tab's first message and what follows it, without that echo. */
function replay(tab: Client) {
  const [first, ...rest] = tab.messages;
  const header = JSON.parse(first) as { type: string; parts: number[][] };
  const text = rest.join('');
  if (header.parts[0]) header.parts[0][0] -= text.length - settled(text).length;
  return { header, text: settled(text) };
}

/** Whether a joining tab has all that its first message announces. */
function isWhole({ messages: [first, ...rest] }: Client): boolean {
  if (!first) return false;
  const { parts } = JSON.parse(first) as { parts: number[][] };
  return rest.join('').length >= parts.reduce((sum, [length]) => sum + length, 0);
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
      const text = settled(tab.text).replace(/.*: (command )?not found.*\n/g, '');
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
      tab.ws.send(data.subarray(0, 50001), { fin: false, binary: true });
      tab.ws.send(data.subarray(50001, 90000), { fin: false });
      tab.ws.send(data.subarray(90000), { fin: true });
      await tab.has(' 200000');
      const text = settled(tab.text);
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
        seen.push(
          settled(first.text.slice(first.messages[0].length)),
          replay(second).text,
          settled(old.text),
        );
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
        `$| = 1; $SIG{WINCH} = sub { my $s = \`stty size\`; chomp $s; print "<$s>"; };
print "\\e[?1049hon\\n"; select(undef, undef, undef, 0.1) for 1..20;`,
      );
      tab.ws.send('perl full.pl\n');
      await tab.has('on\n');
      const joined = new Client(s, '/ws/full/pty?cols=80&rows=24&flow=1&sizes=1');
      await until(() => joined.messages.length > 1);
      const text = () => tab.text.slice(tab.text.indexOf('on\n'));
      await until(() => text().includes('<24 80>'), 1500);
      await Promise.all([tab.close(), joined.close()]);
      return text().match(/<[^>]*>/g);
    });
    expect(sizes).toEqual(['<23 80>', '<24 80>']);
  });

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
      const alive = () => {
        try {
          return process.kill(pid, 0);
        } catch {
          return false;
        }
      };
      await until(() => !alive());
      const left = alive();
      if (left) process.kill(pid, 'SIGKILL');
      await tab.close();
      return left;
    });
  });

  test('/p/:pid finds the session of a shell', async () => {
    await same(async (s) => {
      const tab = await open(s, 'by-pid');
      const info = (await (await fetch(`${s.base}/api/sessions/by-pid`)).json()) as { pid: number };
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
      tab.ws.send('yes 0123456789 | head -c 30000000; echo; echo DONE\n');
      await tab.has('DONE\n', 30000);
      const result = [await stuck.closed(), tab.code];
      await tab.close();
      return result;
    });
    expect(got[0]).toEqual([4003, expect.any(String)]);
  }, 40000);

  test('the last output of a shell arrives before the close', async () => {
    await same(async (s) => {
      const tab = await open(s, 'last');
      tab.ws.send('seq 1 20000; exit 5\n');
      const code = await tab.closed();
      return [
        code,
        settled(tab.text.slice(tab.messages[0].length)).length,
        tab.text.endsWith('20000\n'),
      ];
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
});
