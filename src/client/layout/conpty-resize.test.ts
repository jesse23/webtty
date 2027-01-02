import { describe, expect, test } from 'bun:test';
import type { Terminal } from '../terminal';
import { screenCells } from '../test-support/engine-rows';
import { ManualClock } from '../test-support/manual-clock';
import { loadEngine } from '../test-support/wasm';
import { ConptyResize, MAX_MISSED, MAX_WAITS, REPAINT_WAIT_MS } from './conpty-resize';

/** The resize over a terminal, a link and an output that log into one `log`, after its first fit. */
function setup() {
  const log: string[] = [];
  const clock = new ManualClock();
  const link = { open: true };
  const screen = { rows: [] as string[], alternate: false, cursor: 5, visible: true };
  const term = {
    cols: 80,
    rows: 24,
    canvas: {} as HTMLCanvasElement,
    resize(cols: number, rows: number) {
      log.push(`resize ${cols}x${rows}${resize.applying ? '' : ' (tell)'}`);
      this.cols = cols;
      this.rows = rows;
    },
    syncCellPixelSize: () => log.push('sync'),
    engine: {
      rows: 0,
      isAlternateScreen: () => screen.alternate,
      getCursor: () => ({ y: screen.cursor, visible: screen.visible }),
      getScrollbackLength: () => 0,
      rowAt: (y: number) => ({
        cells: [...(screen.rows[y] ?? '')].map((c) => ({ codepoint: c.codePointAt(0), width: 1 })),
      }),
    } as unknown as Terminal['engine'],
  };
  const resize: ConptyResize = new ConptyResize(
    term,
    {
      isOpen: () => link.open,
      sendResize: (cols, rows) => log.push(`send ${cols}x${rows}`),
    },
    clock,
  );
  resize.resize(100, 30);
  const first = log.splice(0);
  return {
    log,
    clock,
    link,
    screen,
    resize,
    first,
    output: (s: string) => resize.output(s, (d) => log.push(d)),
  };
}

describe('ConptyResize', () => {
  test('the first fit resizes the terminal at once', () => {
    expect(setup().first).toEqual(['resize 100x30 (tell)']);
  });

  test('sends the size and resizes the terminal where the repaint starts', () => {
    const { log, clock, resize, output } = setup();
    resize.resize(90, 40);
    expect(log).toEqual(['send 90x40']);
    expect([resize.cols, resize.rows]).toEqual([90, 40]);
    output('line 1\r\n');
    output('line 2\r\x1b[?25l\x1b[Hline 1\x1b[K');
    output('\x1b[?25l\x1b[H');
    expect(log).toEqual([
      'send 90x40',
      'line 1\r\n',
      'line 2\r',
      'resize 90x40',
      '\x1b[?25l',
      '\x1b[Hline 1\x1b[K',
      '\x1b[?25l\x1b[H',
    ]);
    expect(clock.pending.timers).toBe(0);
  });

  test('stops waiting for a ConPTY that sends no repaints, but not after a single miss', () => {
    const { log, clock, resize, output } = setup();
    resize.resize(90, 40);
    clock.advance(REPAINT_WAIT_MS);
    resize.resize(91, 40);
    output('\x1b[?25l\x1b[H');
    for (let i = 0; i < MAX_MISSED; i++) {
      log.length = 0;
      resize.resize(100 + i, 40);
      expect(log).toEqual([`send ${100 + i}x40`]);
      clock.advance(REPAINT_WAIT_MS);
    }
    log.length = 0;
    resize.resize(120, 40);
    expect(log).toEqual(['resize 120x40 (tell)']);
  });

  test('a repaint that comes after its wait, or a new connection, lets it wait again', () => {
    for (const again of ['repaint', 'connection']) {
      const { log, clock, resize, output } = setup();
      for (let i = 0; i < MAX_MISSED; i++) {
        resize.resize(100 + i * 2, 40);
        clock.advance(REPAINT_WAIT_MS);
      }
      if (again === 'repaint') output('\x1b[?25l\x1b[Hrow');
      else resize.connected();
      log.length = 0;
      resize.resize(120, 40);
      expect(log).toEqual(['send 120x40']);
    }
  });

  test('from the top row, lines ahead of the repaint in one message keep the old size', () => {
    const { log, screen, resize, output } = setup();
    screen.cursor = 0;
    resize.resize(90, 40);
    output('line 1\r\nline 2\r\n\x1b[?25l\x1b[Hline 1\x1b[K');
    expect(log.slice(0, 3)).toEqual(['send 90x40', 'line 1\r\nline 2\r\n', 'resize 90x40']);
  });

  test('from the top row, output that cannot be the repaint does not end the wait', () => {
    const { log, screen, resize, output } = setup();
    screen.cursor = 0;
    resize.resize(90, 40);
    output('line 1\r\n');
    expect(log).toEqual(['send 90x40', 'line 1\r\n']);
  });

  test('from the top row with the cursor hidden, the repaint is not looked for further on', () => {
    const { log, screen, resize, output } = setup();
    screen.cursor = 0;
    screen.visible = false;
    resize.resize(90, 40);
    output('\rrow\x1b[K\x1b[?25h\x1b[?25l');
    expect(log).toEqual(['send 90x40', 'resize 90x40', '\rrow\x1b[K\x1b[?25h\x1b[?25l']);
  });

  // Recorded from ConPTY on Windows 11 (10.0.26200)
  const starts: [string, string][] = [
    ['the first resize', '\x1b[?25l\x1b[8;40;90t\x1b[40;1H\n\x1b[H'],
    ['its size before the cursor is hidden', '\x1b[8;40;90t\x1b[?25l\x1b[H'],
    ['a line end and lines to scroll', '\x1b[?25l\r\n\n\x1b[H'],
    ['a hidden cursor', '\x1b[H'],
    ['a hidden cursor, lines to scroll', '\x1b[40;1H\n\x1b[H'],
    ['colours', '\x1b[?25l\x1b[m\x1b[31m\x1b[44m\x1b[H'],
    ['colours and lines to scroll', '\x1b[?25l\x1b[m\x1b[40;1H\n\n\x1b[31m\x1b[44m\x1b[H'],
  ];
  for (const [name, start] of starts) {
    test(`knows the start of the repaint: ${name}`, () => {
      const { log, resize, output } = setup();
      resize.resize(90, 40);
      output(`line 1\r\n${start}line 1`);
      // With its size first, the engine may resize after it: the engine ignores it
      const before = start.startsWith('\x1b[8') ? '\x1b[8;40;90t' : '';
      expect(log[1]).toBe(`line 1\r\n${before}`);
      expect(log[2]).toBe('resize 90x40');
      expect(log.slice(3).join('')).toBe(`${start.slice(before.length)}line 1`);
    });
  }

  // Got smaller at "line 3": ConPTY had "line 4" too, so its top row is one further down
  const above: [string, string, string[], number][] = [
    [
      'one row that ConPTY has scrolled off',
      'line 2\x1b[K\r\nline 3',
      ['line 1', 'line 2', 'line 3'],
      1,
    ],
    ['two rows, colours', '\x1b[31mline\x1b[m 3\x1b[K', ['line 1', 'line 2', 'line 3  '], 2],
    [
      'a row that goes on in the next one',
      `${'x'.repeat(95)}\r\n`,
      ['a', 'x'.repeat(90), 'xxxxx'],
      1,
    ],
    ['none when the top rows are the same', 'line 1\x1b[K', ['line 1', 'line 1'], 0],
    ['none when the row is not on the screen', 'line 9\x1b[K', ['line 1', 'line 2'], 0],
    ['none when the row is blank', '\x1b[K\r\n', ['line 1', ''], 0],
  ];
  for (const [name, repaint, rows, count] of above) {
    test(`keeps the rows above the repaint in the scrollback: ${name}`, () => {
      const { log, screen, resize, output } = setup();
      screen.rows = rows;
      resize.resize(90, 40);
      output(`\x1b[?25l\x1b[H${repaint}`);
      const scroll = count ? [`\x1b[40;1H${'\n'.repeat(count)}`] : [];
      expect(log.slice(2)).toEqual(['\x1b[?25l', ...scroll, `\x1b[H${repaint}`]);
    });
  }

  test('with the cursor in the top row the repaint does not go home, and starts where it hides the cursor', () => {
    const { log, screen, resize, output } = setup();
    screen.cursor = 0;
    screen.rows = ['line 1', 'line 2'];
    resize.resize(90, 40);
    output('\x1b[?25l\r$ \x1b[K\r\n\x1b[K\x1b[H');
    expect(log).toEqual(['send 90x40', 'resize 90x40', '\x1b[?25l\r$ \x1b[K\r\n\x1b[K\x1b[H']);
  });

  test('scrolls nothing on the alternate screen', () => {
    const { log, screen, resize, output } = setup();
    screen.rows = ['line 1', 'line 2'];
    screen.alternate = true;
    resize.resize(90, 40);
    output('\x1b[Hline 2');
    expect(log.slice(2)).toEqual(['\x1b[Hline 2']);
  });

  test('one resize at a time; of those asked for meanwhile only the last is sent', () => {
    const { log, resize, output } = setup();
    resize.resize(90, 40);
    resize.resize(91, 41);
    resize.resize(92, 42);
    expect([resize.cols, resize.rows]).toEqual([92, 42]);
    output('\x1b[Ha');
    output('\x1b[Hb');
    expect(log).toEqual([
      'send 90x40',
      'resize 90x40',
      'send 92x42',
      '\x1b[Ha',
      'resize 92x42',
      '\x1b[Hb',
    ]);
  });

  test('back to the size on its way sends nothing more', () => {
    const { log, clock, resize, output } = setup();
    resize.resize(90, 40);
    resize.resize(91, 41);
    resize.resize(90, 40);
    output('\x1b[H');
    expect(log).toEqual(['send 90x40', 'resize 90x40', '\x1b[H']);
    expect(clock.pending.timers).toBe(0);
  });

  test('without a repaint the terminal resizes after a wait', () => {
    const { log, clock, resize } = setup();
    resize.resize(90, 40);
    clock.advance(REPAINT_WAIT_MS - 1);
    expect(log).toEqual(['send 90x40']);
    clock.advance(1);
    expect(log).toEqual(['send 90x40', 'resize 90x40']);
  });

  test('waits longer while output from before the repaint still comes, up to a limit', () => {
    const { log, clock, resize, output } = setup();
    resize.resize(90, 40);
    for (let i = 1; i < MAX_WAITS; i++) {
      output('line');
      clock.advance(REPAINT_WAIT_MS);
    }
    expect(log.filter((entry) => entry.startsWith('resize'))).toEqual([]);
    output('line');
    clock.advance(REPAINT_WAIT_MS);
    expect(log.at(-1)).toBe('resize 90x40');
  });

  test('joins at the size of the session, then follows ConPTY to its own', () => {
    const { log, resize, output } = setup();
    expect(resize.joined(100, 30)).toBe(false);
    expect(resize.joined(60, 20)).toBe(true);
    expect([resize.cols, resize.rows]).toEqual([100, 30]);
    output('line 1\r\n');
    output('\x1b[?25l\x1b[Hline 1');
    expect(log).toEqual([
      'resize 60x20',
      'line 1\r\n',
      'resize 100x30',
      '\x1b[?25l',
      '\x1b[Hline 1',
    ]);
  });

  test('joins at its own size while a resize is on its way', () => {
    const { log, resize } = setup();
    resize.resize(90, 40);
    expect(resize.joined(60, 20)).toBe(false);
    expect(log).toEqual(['send 90x40']);
  });

  test('a long line that starts in the scrollback stays whole when the width changes', async () => {
    const long = Array.from({ length: 50 }, (_, i) => String.fromCharCode(97 + (i % 26))).join('');
    const engine = (await loadEngine()).createTerminal(20, 4, { resizePullScrollback: false });
    const term = {
      cols: 20,
      rows: 4,
      engine,
      syncCellPixelSize: () => {},
      resize: (cols: number, rows: number) => engine.resize(cols, rows),
    } as unknown as ConstructorParameters<typeof ConptyResize>[0];
    const link = { isOpen: () => true, sendResize: () => {} };
    const resize = new ConptyResize(term, link, new ManualClock());
    // The screen starts in the middle of the long line, and ConPTY wraps it from there
    engine.write(`\x1b[31mfirst\r\n${long}\r\nsecond\r\nthird`);
    const repaint = `\x1b[?25l\x1b[4;1H\n\x1b[H${long.slice(20)}\r\nsecond\x1b[K\r\nthird\x1b[K\r\nfourth\x1b[K\x1b[4;7H\x1b[?25h`;
    resize.follow(
      repaint,
      { cols: 30, rows: 4 },
      () => term.resize(30, 4),
      (d) => engine.write(d),
    );
    const rows = [];
    for (let y = 0; y < engine.getScrollbackLength(); y++) rows.push(engine.rowAt(y)?.cells);
    for (let y = 0; y < 4; y++) rows.push(screenCells(engine, y));
    const text = rows.map((row) =>
      (row ?? []).map((c) => (c.codepoint ? String.fromCodePoint(c.codepoint) : '')).join(''),
    );
    expect(text).toEqual(['first', long.slice(0, 20), long.slice(20), 'second', 'third', 'fourth']);
    // The repaint goes on with the colour the output had
    const [red, repainted] = [engine.rowAt(0)?.cells[0], screenCells(engine, 3)?.[0]];
    expect(repainted?.fg_r).toBe(red?.fg_r);
    engine.free();
  });

  test('without a connection the terminal resizes at once', () => {
    const { log, link, resize } = setup();
    link.open = false;
    resize.resize(90, 40);
    expect(log).toEqual(['resize 90x40 (tell)']);
  });

  test('a new connection finds the terminal at the last size asked for', () => {
    const { log, clock, link, resize } = setup();
    resize.resize(90, 40);
    resize.resize(91, 41);
    link.open = false;
    resize.connected();
    expect(log).toEqual(['send 90x40', 'resize 91x41']);
    resize.connected();
    expect(log).toHaveLength(2);
    expect(clock.pending.timers).toBe(0);
  });

  test('passes the cell size on, and stops waiting on dispose', () => {
    const { log, clock, resize } = setup();
    resize.syncCellPixelSize();
    resize.resize(90, 40);
    resize.dispose();
    clock.advance(REPAINT_WAIT_MS);
    expect(log).toEqual(['sync', 'send 90x40']);
  });
});
