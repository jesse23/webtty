// Tests for one Session over a fake PTY and fake sockets: output and scrollback, the PTY's
// start and exit, client attach and detach, close, events and the JSON view (ADR 062).
import { describe, expect, mock, test } from 'bun:test';
import { homedir } from 'node:os';
import { ApcSplitter } from '../../client/features/kitty/protocol/apc-splitter';
import { DEFAULT_CONFIG } from '../../config';
import type { PtySpawnOptions } from '../../pty';
import { FakePty } from '../../test-support/fake-pty';
import { FakeSocket } from '../../test-support/fake-socket';
import { WS_CLOSE } from '../ws/close-codes';
import {
  type PtySpawnDeps,
  REDRAW_PAUSE_MS,
  Session,
  type SessionExitHost,
  sessionToJson,
} from './session';
import { sessionBanner } from './session-banner';

/** Lets the pacer's end() promise chain run. */
const settle = () => new Promise((resolve) => setTimeout(resolve, 0));

/** A session wired to a FakePty, with every step it takes written to one log. */
function fixture(scrollback = DEFAULT_CONFIG.scrollback) {
  const log: string[] = [];
  const pty = new FakePty(log);
  const spawnPty = mock((options: PtySpawnOptions) => {
    const { cols, rows, ...rest } = options;
    log.push(`spawn ${cols}x${rows} ${JSON.stringify(rest)}`);
    return pty;
  });
  const deps: PtySpawnDeps = {
    loadConfig: () => ({ ...DEFAULT_CONFIG, scrollback, shell: '/bin/sh', env: { A: '1' } }),
    spawnPty,
    runner: 'bunx',
  };
  const host: SessionExitHost = {
    removeExited: (id) => log.push(`removeExited ${id}`),
    notifyIfEmpty: () => log.push('notifyIfEmpty'),
  };
  const session = new Session('s', '/work');
  return { log, pty, spawnPty, deps, host, session };
}

describe('new Session', () => {
  test('starts with no shell, no clients and no scrollback', () => {
    const session = new Session('test', '/tmp');
    expect(session.id).toBe('test');
    expect(session.baseDir).toBe('/tmp');
    expect(session.pty).toBeNull();
    expect(session.clients.size).toBe(0);
    expect(session.subscribers.size).toBe(0);
    expect(session.scrollback).toBe('');
    expect(typeof session.createdAt).toBe('number');
  });

  test('defaults baseDir to the home directory', () => {
    expect(new Session('test').baseDir).toBe(homedir());
  });
});

describe('session output', () => {
  test('pauses the PTY the session holds when its only client falls behind', () => {
    const session = new Session('test-output');
    const pause = mock(() => {});
    session.pty = { pid: 1, pause } as never;
    const ws = { readyState: 1, OPEN: 1, bufferedAmount: 0, send() {}, close() {} };
    session.output.add(ws, true);
    session.output.broadcast('x'.repeat(2 * 1024 * 1024));
    expect(pause).toHaveBeenCalledTimes(1);
  });
});

describe('Session.ensurePty', () => {
  test('the first client spawns the shell with the config, then gets the banner, then the PTY a newline', () => {
    const { log, deps, host, session } = fixture();
    const ws = new FakeSocket(log);
    session.attach(ws, false);
    session.ensurePty(ws, 100, 30, deps, host);
    expect(log).toEqual([
      `spawn 100x30 ${JSON.stringify({ shell: '/bin/sh', term: DEFAULT_CONFIG.term, colorTerm: DEFAULT_CONFIG.colorTerm, cwd: '/work', env: { A: '1' } })}`,
      `ws.send ${JSON.stringify(sessionBanner('bunx').slice(0, 20))}`,
      'pty.write "\\n"',
    ]);
    expect(ws.sent).toEqual([sessionBanner('bunx')]);
    expect(session.scrollback).toBe(sessionBanner('bunx'));
  });

  test.each([
    ['detect', { args: ['--rcfile', '/x'], env: { A: '1', Z: '2' } }],
    ['none', { env: { A: '1' } }],
  ] as const)('shellIntegration "%s" decides what the shell is started with', (mode, expected) => {
    const { deps, host, session, spawnPty } = fixture();
    const integrateShell = mock(() => ({ args: ['--rcfile', '/x'], env: { Z: '2' } }));
    const loadConfig = () => ({ ...deps.loadConfig(), shellIntegration: mode });
    const ws = new FakeSocket();
    session.attach(ws, false);
    session.ensurePty(ws, 80, 24, { ...deps, loadConfig, integrateShell }, host);
    if (mode === 'detect') expect(integrateShell).toHaveBeenCalledWith('/bin/sh', { A: '1' });
    else expect(integrateShell).not.toHaveBeenCalled();
    const { args, env } = spawnPty.mock.calls[0][0];
    expect({ ...(args && { args }), env }).toEqual(expected as never);
  });

  test('a later client is sent the scrollback before the PTY is resized, and nothing is spawned', () => {
    const { log, deps, host, session, spawnPty, pty } = fixture();
    const first = new FakeSocket(log, 'first');
    session.attach(first, false);
    session.ensurePty(first, 80, 24, deps, host);
    pty.emitData('hello');
    log.length = 0;

    const second = new FakeSocket(log, 'second');
    session.attach(second, false);
    session.ensurePty(second, 120, 40, deps, host);
    expect(spawnPty).toHaveBeenCalledTimes(1);
    expect(log).toEqual([
      `second.send ${JSON.stringify(session.scrollback.slice(0, 20))}`,
      'pty.resize 120x40',
    ]);
    expect(second.sent).toEqual([`${sessionBanner('bunx')}hello`]);
  });

  test('a client that asks for the sizes is told which part of the replay has which (ADR 077)', () => {
    const { deps, host, session, pty } = fixture();
    const banner = sessionBanner('bunx');
    const join = (cols: number, rows: number, sized: boolean) => {
      const ws = new FakeSocket();
      session.attach(ws, true);
      session.ensurePty(ws, cols, rows, deps, host, sized);
      return ws.sent;
    };
    expect(join(80, 24, true)).toEqual([banner]);
    // The query was answered live, so it is left out of the replay and of the length
    pty.emitData('\x1b[?2004hab\x1b[c');
    session.resize(100, 30);
    pty.emitData('cd\x1b');
    expect(join(120, 40, true)).toEqual([
      JSON.stringify({
        type: 'replay',
        parts: [
          [8 + banner.length + 8 + 2, 80, 24],
          [3, 100, 30],
        ],
      }),
      `\x1b[?2004h${banner}\x1b[?2004habcd\x1b`,
    ]);
    // Without it, the replay is all there is; the size the last client had is noted
    pty.emitData('[me');
    expect(join(120, 40, false)).toEqual([`\x1b[?2004h${banner}\x1b[?2004habcd\x1b[me`]);
    expect(JSON.parse(join(120, 40, true)[0]).parts.at(-1)).toEqual([4, 120, 40]);
  });

  test('a later client is put back in the input modes the trimmed scrollback no longer sets (ADR 070)', () => {
    const { deps, host, session, pty } = fixture(8);
    const first = new FakeSocket();
    session.attach(first, false);
    session.ensurePty(first, 80, 24, deps, host);
    pty.emitData('\x1b[?2004h\x1b[?1000;1006h');
    pty.emitData('0123456789');
    expect(session.scrollback).toBe('23456789');

    const second = new FakeSocket();
    session.attach(second, false);
    session.ensurePty(second, 80, 24, deps, host);
    expect(second.sent).toEqual(['\x1b[?1000;1006;2004h23456789']);
  });

  describe('a full-screen program redraws for a client that joins', () => {
    const pause = () => new Promise((resolve) => setTimeout(resolve, REDRAW_PAUSE_MS + 30));

    /** A session at 80x24 whose program wrote `output`, and a way for more tabs to join it. */
    function running(output: string, more: Partial<PtySpawnDeps> = {}) {
      const { log, deps, host, session, pty } = fixture();
      const join = (cols: number, rows: number) => {
        const ws = new FakeSocket();
        session.attach(ws, true);
        session.ensurePty(ws, cols, rows, { ...deps, ...more }, host, true);
        return ws;
      };
      join(80, 24);
      pty.emitData(output);
      log.length = 0;
      return { log, session, pty, join };
    }

    test('at the size the PTY has, it is one row shorter for a moment', async () => {
      const { log, session, join } = running('\x1b[?1049h');
      join(80, 24);
      // What the tab sends once it is open, and a second tab, do not cut the pause short
      session.resize(80, 24);
      join(80, 24);
      expect(log).toEqual(['pty.resize 80x24', 'pty.resize 80x23']);
      await pause();
      expect(log.slice(2)).toEqual(['pty.resize 80x24']);
      // The clients never had the shorter size, so the replay does not name it
      expect(JSON.parse(join(80, 24).sent[0]).parts).toHaveLength(1);
      await pause();
    });

    test('a new size during the pause is the one that stays', async () => {
      const { log, session, join } = running('\x1b[?1049h');
      join(80, 24);
      session.resize(100, 30);
      await pause();
      expect(log.at(-1)).toBe('pty.resize 100x30');
    });

    test.each([
      ['at another size', '\x1b[?1049h', 100, {}],
      ['at a shell prompt', '$ ', 80, {}],
      ['behind ConPTY (ADR 077)', '\x1b[?1049h', 80, { conpty: true }],
    ])('%s the PTY is only given the size', async (_name, output, cols, more) => {
      const { log, join } = running(output, more);
      join(cols, 24);
      await pause();
      expect(log).toEqual([`pty.resize ${cols}x24`]);
    });

    test('a shell that exits during the pause is not resized', async () => {
      const { log, pty, join } = running('\x1b[?1049h');
      join(80, 24);
      pty.emitExit();
      await pause();
      expect(log.filter((entry) => entry.startsWith('pty.resize'))).toHaveLength(2);
    });

    test('a PTY that refuses the size after the pause does not stop the server', async () => {
      const { log, pty, join } = running('\x1b[?1049h');
      join(80, 24);
      pty.resize = () => {
        log.push('refused');
        throw new Error('ioctl(2) failed, EBADF');
      };
      await pause();
      expect(log.at(-1)).toBe('refused');
    });
  });

  describe('terminal queries (ADR 076)', () => {
    /** Joins a socket: a tab, or a client that does not acknowledge, such as a script. */
    const joiner = ({ deps, host, session }: ReturnType<typeof fixture>) => {
      return (tab = true) => {
        const ws = new FakeSocket();
        session.attach(ws, tab);
        session.ensurePty(ws, 80, 24, deps, host);
        return ws;
      };
    };
    const banner = sessionBanner('bunx');

    test('those a tab was sent are not replayed; those no tab was sent are, once', () => {
      const f = fixture();
      const join = joiner(f);
      join();
      f.pty.emitData('a\x1b[>q\x1b[6');
      f.pty.emitData('nb');
      expect(join().sent).toEqual([`${banner}ab`]);

      for (const ws of [...f.session.clients]) f.session.detach(ws);
      f.pty.emitData('c\x1b[cd');
      expect(join().sent).toEqual([`${banner}abc\x1b[cd`]);
      expect(join().sent).toEqual([`${banner}abcd`]);
    });

    test('a client that is not a tab leaves them for the next tab', () => {
      const f = fixture();
      const join = joiner(f);
      const script = join(false);
      f.pty.emitData('\x1b[c');
      expect(script.sent.slice(1)).toEqual(['\x1b[c']);
      expect(join(false).sent).toEqual([`${banner}\x1b[c`]);
      expect(join().sent).toEqual([`${banner}\x1b[c`]);
      expect(join().sent).toEqual([banner]);
    });

    test('one split between a tab that left and no tab is replayed whole', () => {
      const f = fixture();
      const join = joiner(f);
      const first = join();
      f.pty.emitData('\x1b[');
      f.session.detach(first);
      f.pty.emitData('6n');
      expect(join().sent).toEqual([`${banner}\x1b[6n`]);
    });

    test('live, only the tab opened or typed in last is sent them', () => {
      const f = fixture();
      const join = joiner(f);
      const [a, b] = [join(), join()];
      f.pty.emitData('1\x1b[c');
      f.session.input(a, 'tmux\r');
      expect(f.log.at(-1)).toBe('pty.write "tmux\\r"');
      f.pty.emitData('2\x1b[c');
      f.session.detach(a);
      f.pty.emitData('3\x1b[c');
      expect(a.sent.slice(1)).toEqual(['1', '2\x1b[c']);
      expect(b.sent.slice(1)).toEqual(['1\x1b[c', '2', '3\x1b[c']);
    });
  });

  test('a later client with no scrollback is only resized', () => {
    const { log, deps, host, session } = fixture();
    session.pty = new FakePty(log);
    const ws = new FakeSocket(log);
    session.attach(ws, false);
    session.ensurePty(ws, 90, 20, deps, host);
    expect(log).toEqual(['pty.resize 90x20']);
  });

  test('output is broadcast to every client and kept in a ring of config.scrollback characters', () => {
    const { deps, host, session, pty } = fixture(8);
    const a = new FakeSocket();
    const b = new FakeSocket();
    session.attach(a, false);
    session.ensurePty(a, 80, 24, deps, host);
    session.attach(b, false);
    pty.emitData('0123456789');
    expect(session.scrollback).toBe('23456789');
    pty.emitData('ab');
    expect(session.scrollback).toBe('456789ab');
    expect(a.sent.slice(1)).toEqual(['0123456789', 'ab']);
    expect(b.sent).toEqual(['0123456789', 'ab']);
  });

  test('image data is sent live as it is and kept out of the scrollback (ADR 072)', () => {
    const { deps, host, session, pty } = fixture(200);
    const first = new FakeSocket();
    session.attach(first, false);
    session.ensurePty(first, 80, 24, deps, host);
    pty.emitData('text before\r\n');
    const frame = ['\x1b_Ga=T,C=1,f=32,s=100,v=100;', 'QUJD'.repeat(5000), 'QUJD\x1b', '\\after'];
    for (const chunk of frame) pty.emitData(chunk);
    expect(first.sent.slice(2)).toEqual(frame);
    expect(session.scrollback.endsWith('text before\r\nafter')).toBe(true);
    expect(session.scrollback).not.toContain('QUJD');
  });

  test('a client that joins inside an image drops the rest of it, and only it is sent the opener', () => {
    const { deps, host, session, pty } = fixture();
    const first = new FakeSocket();
    session.attach(first, true);
    session.ensurePty(first, 80, 24, deps, host);
    pty.emitData('before \x1b_Ga=T,C=1,s=1,v=1;QUJD');

    const late = new FakeSocket();
    session.attach(late, true);
    session.ensurePty(late, 80, 24, deps, host);
    expect(late.sent).toEqual([`${sessionBanner('bunx')}before \x1b_X`]);
    pty.emitData('QUJDQUJD\x1b');
    pty.emitData('\\after');
    expect(first.sent.slice(-2).join('')).toBe('QUJDQUJD\x1b\\after');

    const splitter = new ApcSplitter();
    const segments = late.sent.flatMap((data) => splitter.feed(data));
    const text = segments.map((segment) => (segment.type === 'text' ? segment.text : ''));
    expect(text.join('')).toBe(`${sessionBanner('bunx')}before after`);
    // Not a graphics command, so the client neither draws nor answers it.
    const apcs = segments.flatMap((segment) => (segment.type === 'apc' ? [segment.body] : []));
    expect(apcs).toEqual(['XQUJDQUJD']);
    expect(session.scrollback).toBe(`${sessionBanner('bunx')}before after`);
  });

  test('a trimmed scrollback does not start inside an escape sequence', () => {
    const { deps, host, session, pty } = fixture(8);
    const ws = new FakeSocket();
    session.attach(ws, false);
    session.ensurePty(ws, 80, 24, deps, host);
    pty.emitData('\x1b[38;5;1mred');
    pty.emitData('dish');
    expect(session.scrollback).toBe('reddish');
  });

  test('the config is read when the shell spawns, not before', () => {
    const { deps, host, session } = fixture();
    const loadConfig = mock(deps.loadConfig);
    const ws = new FakeSocket();
    session.attach(ws, false);
    expect(loadConfig).not.toHaveBeenCalled();
    session.ensurePty(ws, 80, 24, { ...deps, loadConfig }, host);
    expect(loadConfig).toHaveBeenCalledTimes(1);
  });
});

describe('Session exit', () => {
  test('unregisters, closes open subscribers, clears the PTY, closes clients, then reports empty', async () => {
    const { log, deps, host, session, pty } = fixture();
    const ws = new FakeSocket(log, 'client');
    const sub = new FakeSocket(log, 'sub');
    const closedSub = new FakeSocket(log, 'gone');
    closedSub.readyState = 3;
    session.attach(ws, true);
    session.ensurePty(ws, 80, 24, deps, host);
    session.subscribers.add(sub);
    session.subscribers.add(closedSub);
    log.length = 0;

    pty.emitExit();
    expect(session.pty).toBeNull();
    expect(session.subscribers.size).toBe(0);
    expect(sub.closed).toEqual({ code: WS_CLOSE.SESSION_GONE, reason: 'shell exited' });
    expect(closedSub.closed).toBeNull();
    expect(log).toEqual([
      'removeExited s',
      `sub.close ${WS_CLOSE.SESSION_GONE}`,
      `client.close ${WS_CLOSE.SESSION_GONE}`,
    ]);
    await settle();
    expect(log.at(-1)).toBe('notifyIfEmpty');
  });

  test('a client behind the output is flushed before it is closed and before onEmpty', async () => {
    const { log, deps, host, session, pty } = fixture();
    const ws = new FakeSocket(log, 'client');
    session.attach(ws, true);
    session.ensurePty(ws, 80, 24, deps, host);
    const big = 'x'.repeat(2 * 1024 * 1024);
    pty.emitData(big);
    pty.emitData('tail');
    pty.emitExit();
    await settle();
    expect(log).not.toContain('notifyIfEmpty');
    expect(ws.closed).toBeNull();

    session.output.ack(ws, sessionBanner('bunx').length + big.length);
    expect(ws.sent.at(-1)).toBe('tail');
    expect(ws.closed).toEqual({ code: WS_CLOSE.SESSION_GONE, reason: 'shell exited' });
    await settle();
    expect(log.indexOf('removeExited s')).toBeLessThan(
      log.indexOf(`client.close ${WS_CLOSE.SESSION_GONE}`),
    );
    expect(log.at(-1)).toBe('notifyIfEmpty');
  });
});

describe('Session.attach and detach', () => {
  test('detach removes the client from the set and the pacer', () => {
    const session = new Session('s');
    const ws = new FakeSocket();
    session.attach(ws, false);
    expect(session.clients.has(ws)).toBe(true);
    session.detach(ws);
    expect(session.clients.size).toBe(0);
    session.output.broadcast('after');
    expect(ws.sent).toEqual([]);
  });
});

describe('Session.close', () => {
  test('kills the shell and closes every client and subscriber with the code', () => {
    const log: string[] = [];
    const session = new Session('s');
    session.pty = new FakePty(log);
    session.clients.add(new FakeSocket(log, 'client'));
    session.subscribers.add(new FakeSocket(log, 'sub'));
    session.close(WS_CLOSE.SERVER_STOPPED, 'server stopped');
    expect(log).toEqual(['pty.kill', 'client.close 1001', 'sub.close 1001']);
    expect(session.subscribers.size).toBe(0);
  });

  test('a session without a shell just closes its sockets', () => {
    const session = new Session('s');
    const ws = new FakeSocket();
    session.clients.add(ws);
    session.close(WS_CLOSE.SESSION_GONE, 'session deleted');
    expect(ws.closed).toEqual({ code: 4001, reason: 'session deleted' });
  });
});

describe('Session.broadcastEvent', () => {
  test('sends the line to open subscribers only', () => {
    const session = new Session('s');
    const open = new FakeSocket();
    const closed = new FakeSocket();
    closed.readyState = 3;
    session.subscribers.add(open);
    session.subscribers.add(closed);
    session.broadcastEvent('{"a":1}');
    expect(open.sent).toEqual(['{"a":1}']);
    expect(closed.sent).toEqual([]);
  });
});

describe('sessionToJson', () => {
  test('connected is false when no clients', () => {
    expect(sessionToJson(new Session('test')).connected).toBe(false);
  });

  test('connected is true when clients set is non-empty', () => {
    const session = new Session('test');
    session.clients.add(new FakeSocket());
    expect(sessionToJson(session).connected).toBe(true);
  });

  test('includes id, createdAt and baseDir', () => {
    const json = sessionToJson(new Session('test', '/tmp'));
    expect(json.id).toBe('test');
    expect(json.baseDir).toBe('/tmp');
    expect(typeof json.createdAt).toBe('number');
  });

  test('pid is null when pty is not yet spawned', () => {
    expect(sessionToJson(new Session('test-pid-null')).pid).toBeNull();
  });

  test('pid reflects pty pid when pty is set', () => {
    const session = new Session('test-pid-set');
    session.pty = new FakePty([], 12345);
    expect(sessionToJson(session).pid).toBe(12345);
  });
});
