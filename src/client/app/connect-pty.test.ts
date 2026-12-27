import { describe, expect, test } from 'bun:test';
import { fakeWebSocket } from '../test-support/fake-socket';
import { FakeTerminal } from '../test-support/fake-terminal';
import { FakeWindow } from '../test-support/fake-window';
import { ManualClock } from '../test-support/manual-clock';
import { loadGhostty } from '../vendor/tests/support/wasm';
import { connectPty, type PtyParts, RESET_COLORS } from './connect-pty';

/** A connection on fakes whose parts and terminal log each call into one list. */
function connected(more: Partial<PtyParts> = {}) {
  const log: string[] = [];
  const term = new FakeTerminal();
  const sockets = fakeWebSocket();
  const clock = new ManualClock();
  const win = new FakeWindow('https://example.test/s/work');
  term.resyncFocus = () => log.push(`term.resyncFocus sent=${sockets.last().sent.length}`);
  term.write = (data) => log.push(`term.write ${String(data).length}`);
  term.reset = () => log.push('term.reset');
  const parts: PtyParts = {
    replay: {
      connected: () => log.push('replay.connected'),
      output: (chars) => log.push(`replay.output ${chars}`),
      parsed: () => log.push('replay.parsed'),
    },
    graphics: {
      reset: () => log.push(`graphics.reset sent=${sockets.last().sent.length}`),
      feed: (data) => log.push(`graphics.feed ${data}`),
    },
    smoothScroll: { onOutput: () => log.push('smoothScroll.onOutput') },
    connected: () => log.push('clipboard.connected'),
    ...more,
  };
  const connection = connectPty(
    'work',
    term.asTerminal(),
    {
      window: win.asWindow(),
      WebSocket: sockets.WebSocket,
      setTimeout: clock.setTimeout,
      clearTimeout: clock.clearTimeout,
      performance: { now: clock.now },
    },
    parts,
  );
  return { log, sockets, clock, win, term, connection };
}

describe('connectPty', () => {
  test('connects at once to the session, telling the clipboard and then the replay', () => {
    const { log, sockets } = connected();
    expect(sockets.last().url).toBe(
      'wss://example.test/ws/work/pty?cols=80&rows=24&flow=1&sizes=1',
    );
    expect(log).toEqual(['clipboard.connected', 'replay.connected']);
  });

  test('on open: graphics start over, the size goes out, then the focus is resynced', () => {
    const { log, sockets } = connected();
    log.length = 0;
    sockets.last().open();
    expect(log).toEqual(['graphics.reset sent=0', 'term.resyncFocus sent=1']);
    expect(sockets.last().sent).toEqual([JSON.stringify({ type: 'resize', cols: 80, rows: 24 })]);
  });

  test('each message runs the pipeline in order, and its ack follows on the clock', () => {
    const { log, sockets, clock } = connected();
    const socket = sockets.last();
    socket.open();
    log.length = 0;
    socket.receive('hello');
    expect(log).toEqual([
      'replay.output 5',
      'graphics.feed hello',
      'replay.parsed',
      'smoothScroll.onOutput',
    ]);
    clock.advance(100);
    expect(socket.sent.at(-1)).toBe(JSON.stringify({ type: 'ack', chars: 5 }));
  });

  test('the replay is parsed at its sizes, then the engine has the terminal size again (ADR 077)', () => {
    const { log, sockets, term, clock } = connected();
    let reports = 0;
    term.wasmTerm = {
      resize: (cols: number, rows: number) => {
        reports++;
        log.push(`engine ${cols}x${rows}`);
      },
      readResponse: () => (reports > 0 ? `report ${reports--}` : null),
    };
    const socket = sockets.last();
    socket.open();
    const sent = socket.sent.length;
    log.length = 0;
    const parts = '{"type":"replay","parts":[[2,100,30],[3,80,24]]}';
    for (const message of [parts, 'ab', 'cde']) socket.receive(message);
    expect(log).toEqual([
      'replay.output 3',
      'engine 100x30',
      'graphics.feed ab',
      'engine 80x24',
      'graphics.feed cde',
      'engine 80x24',
      'replay.parsed',
      'smoothScroll.onOutput',
    ]);
    // The report of the size the terminal has now is left to be sent, the replay's are not
    expect(reports).toBe(1);
    expect(term.calls).toEqual(['syncCellPixelSize']);
    clock.advance(100);
    expect(socket.sent.slice(sent)).toEqual([
      JSON.stringify({ type: 'ack', chars: parts.length + 5 }),
    ]);
  });

  test('behind ConPTY only live output is searched for the repaint, not the replay (ADR 077)', () => {
    const searched: string[] = [];
    const { log, sockets } = connected({
      conptyResize: {
        connected: () => {},
        output: (data, write) => {
          searched.push(data);
          write(data);
        },
        follow: () => {},
        joined: () => false,
      },
    });
    const socket = sockets.last();
    socket.open();
    for (const message of ['{"type":"replay","parts":[[3,80,24]]}', '\x1b[Hlive', 'more']) {
      socket.receive(message);
    }
    expect(searched).toEqual(['live', 'more']);
    expect(log).toContain('graphics.feed \x1b[H');
  });

  test('behind ConPTY the terminal joins at the size the session has (ADR 077)', () => {
    const joined: string[] = [];
    const { sockets, term } = connected({
      conptyResize: {
        connected: () => {},
        output: (data, write) => write(data),
        follow: () => {},
        joined: (cols, rows) => joined.push(`${cols}x${rows}`) > 0,
      },
    });
    const socket = sockets.last();
    socket.open();
    for (const message of ['{"type":"replay","parts":[[1,80,24],[2,100,30]]}', 'abc']) {
      socket.receive(message);
    }
    expect(joined).toEqual(['100x30']);
    expect(term.calls).toEqual([]);
  });

  test('a closed socket stops its ack timer before the reconnect', () => {
    const { sockets, clock } = connected();
    const socket = sockets.last();
    socket.open();
    socket.receive('hello');
    socket.serverClose(1006);
    expect(clock.pending.timers).toBe(1);
    clock.advance(2000);
    expect(sockets.sockets).toHaveLength(2);
    expect(socket.sent).toHaveLength(1);
  });

  test('a reconnect after a lost connection resets the app colours before the replay (ADR 073)', () => {
    const { log, sockets, clock } = connected();
    sockets.last().open();
    expect(log.some((entry) => entry.startsWith('term.write'))).toBe(false);
    sockets.last().serverClose(1006);
    clock.advance(2000);
    log.length = 0;
    sockets.last().open();
    sockets.last().receive('replay');
    expect(log.slice(0, 5)).toEqual([
      'graphics.reset sent=0',
      `term.write ${RESET_COLORS.length}`,
      'term.resyncFocus sent=1',
      'replay.output 6',
      'graphics.feed replay',
    ]);
  });

  test('a fell-behind close resets the terminal before the replay; a gone session closes the tab', () => {
    const { log, sockets, clock, win } = connected();
    sockets.last().open();
    log.length = 0;
    sockets.last().serverClose(4003);
    expect(log.slice(0, 2)).toEqual(['term.reset', expect.stringMatching(/^term\.write/)]);
    sockets.last().serverClose(4001);
    clock.advance(2000);
    expect(win.calls).toEqual(['close']);
  });
});

describe('RESET_COLORS', () => {
  test('puts the configured colours back in the real engine (ADR 073)', async () => {
    const term = (await loadGhostty()).createTerminal(10, 3, { bgColor: 0x1f2021 });
    term.write('\x1b]10;#aabbcc\x07\x1b]11;#112233\x07\x1b]12;#010203\x07\x1b[?5h');
    expect(term.getColorOverrides().background).toBe(0xaabbcc);
    // The connection was lost inside a sequence
    term.write(`\x1b]0;cut${RESET_COLORS}`);
    expect(term.getColorOverrides()).toEqual({ foreground: null, background: null, cursor: null });
    term.free();
  });
});
