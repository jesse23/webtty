import { describe, expect, test } from 'bun:test';
import { ManualClock } from '../../../test-support/manual-clock';
import type { EngineCell, EngineRow, RenderStateCursor } from '../../engine/cell-types';
import type { CellPainter } from '../../terminal/render/cell-painter';
import {
  CURSOR_BLINK_INTERVAL_MS,
  CursorBlink,
  CursorPainter,
} from '../../terminal/render/cursor-painter';
import { DEFAULT_THEME } from '../../terminal/render/default-theme';
import type { PaintSettings } from '../../terminal/render/renderable';
import { ROW_INVALID, ROW_JOINED } from '../../terminal/render/row-band';
import { screenText } from '../support/engine-rows';
import { recordingContext } from '../support/recording-context';
import { COLS, ROWS, rasterRenderer, writtenTerminal } from '../support/renderer-harness';
import { loadEngine } from '../support/wasm';

describe('CursorBlink', () => {
  test('is on and off for 530 ms each while it blinks, and on when steady', () => {
    const clock = new ManualClock(5000);
    const blink = new CursorBlink(clock.now);
    expect(CURSOR_BLINK_INTERVAL_MS).toBe(530);
    expect([blink.isOn(false), blink.isOn(true)]).toEqual([true, true]);
    clock.advance(529);
    expect(blink.isOn(true)).toBe(true);
    clock.advance(1);
    expect(blink.isOn(true)).toBe(false);
    clock.advance(530);
    expect(blink.isOn(true)).toBe(true);
    clock.advance(530);
    expect(blink.isOn(false)).toBe(true);
    // A new blink starts on
    clock.advance(100);
    expect(blink.isOn(true)).toBe(true);
    clock.advance(530);
    expect(blink.isOn(true)).toBe(false);
  });
});

describe('CursorPainter', () => {
  const settings: PaintSettings = {
    fontSize: 15,
    fontFamily: 'mono',
    metrics: { width: 8, height: 20, baseline: 14 },
    theme: { ...DEFAULT_THEME, cursor: '#c0ffee', cursorAccent: '#000001' },
    devicePixelRatio: 1,
  };
  const cell = { codepoint: 0x61, width: 1 } as EngineCell;

  /** A cursor at column `x` of screen row `y`. */
  const cursor = (x: number, y: number, style: RenderStateCursor['style'] = 'block') =>
    ({ x, y, style }) as RenderStateCursor;

  function painter() {
    const texts: string[] = [];
    const cells: Pick<CellPainter, 'paintCellText'> = {
      paintCellText: (_ctx, row, _cell, x, y, color) =>
        texts.push(`${row.grapheme(x)} ${x},${y} ${color}`),
    };
    const counter = { draws: 0 };
    return { p: new CursorPainter(cells, settings, counter), texts, counter };
  }

  const row: EngineRow = {
    cells: [cell, cell, cell],
    grapheme: (col) => (col === 1 ? 'e\u0301' : 'a'),
  };

  test.each([
    ['underline', ['fillStyle=#c0ffee', 'fillRect(16,57,8,3)']],
    ['bar', ['fillStyle=#c0ffee', 'fillRect(16,40,2,20)']],
  ] as const)('the %s cursor fills its shape', (style, calls) => {
    const t = painter();
    const { ctx, calls: drawn } = recordingContext();
    t.p.paint(ctx, cursor(2, 0, style), 2, row);
    expect(drawn).toEqual([...calls]);
    expect(t.texts).toEqual([]);
    expect(t.counter.draws).toBe(1);
  });

  test('the block cursor draws its cell again in the accent colour, with its grapheme', () => {
    const t = painter();
    const { ctx, calls } = recordingContext();
    t.p.paint(ctx, cursor(1, 2), 5, row);
    expect(calls).toEqual([
      'fillStyle=#c0ffee',
      'fillRect(8,100,8,20)',
      'save()',
      'beginPath()',
      'rect(8,100,8,20)',
      'clip()',
      'restore()',
    ]);
    expect(t.texts).toEqual(['e\u0301 1,5 #000001']);
    // No row under it: only the block
    t.texts.length = 0;
    t.p.paint(recordingContext().ctx, cursor(1, 2), 5, null);
    expect(t.texts).toEqual([]);
  });

  test('moveTo keeps the same cursor and invalidates a moved, hidden or reshaped one', () => {
    const t = painter();
    const state = () => new Uint8Array(8).fill(ROW_JOINED);
    /** Moves to `next`, screen row 0 at canvas row `origin`; the rows that are then invalid. */
    const move = (next: RenderStateCursor | null, origin = 0) => {
      const s = state();
      const same = t.p.moveTo(s, origin, next);
      return [same, ...[...s.keys()].filter((k) => s[k] === ROW_INVALID)];
    };
    // Nothing drawn yet: nothing to invalidate
    expect(move(cursor(3, 2))).toEqual([false]);
    expect(move(cursor(3, 2))).toEqual([true]);
    // Moved a column, moved a row, hidden, still hidden
    expect(move(cursor(4, 2))).toEqual([false, 2]);
    expect(move(cursor(4, 3))).toEqual([false, 2]);
    expect(move(null)).toEqual([false, 3]);
    expect(move(null)).toEqual([false]);
    // A shape change once, then the same again
    expect(move(cursor(3, 2))).toEqual([false]);
    expect(move(cursor(3, 2, 'bar'))).toEqual([false, 2]);
    expect(move(cursor(3, 2, 'bar'))).toEqual([true]);
    // A copied scroll moves the row the cursor is drawn in
    expect(move(cursor(3, 2, 'bar'), 2)).toEqual([true]);
    expect(move(null, 3)).toEqual([false, 5]);
  });
});

describe('the cursor through the renderer', () => {
  test(`a translucent cursor drawn again is not blended over itself`, async () => {
    const term = await writtenTerminal();
    const theme = { cursor: 'rgba(255, 0, 0, 0.3)' };
    // A block, a bar and an underline
    for (const ps of [2, 6, 4]) {
      term.write(`\x1b[${ps} q`);
      const live = rasterRenderer(2, { theme });
      live.r.render(term, true, 0, 1);
      // Idle frames, a scroll away and back, and a frame that repaints the cursor row
      for (const [y, force] of [
        [0, false],
        [0, false],
        [2, false],
        [0, false],
        [0, false],
        [0, true],
        [0, false],
      ] as const) {
        live.r.render(term, force, y, 1);
        const full = rasterRenderer(2, { theme });
        full.r.render(term, true, y, 1);
        expect(live.shown()).toEqual(full.shown());
      }
      live.r.dispose();
    }
    term.free();
  });

  test(`draws the cursor shape the engine reports, a new one on the next frame (ADR 049)`, async () => {
    const term = await writtenTerminal();
    const options = { theme: { cursor: '#c0ffee' } };
    const live = rasterRenderer(2, options);
    const pixels = () => live.shown().filter((p) => p === '#c0ffee').length;
    // The cell is 16 by 30 device pixels: an underline is 4 lines of it, a bar 4 columns
    term.write('\x1b[4 q');
    live.r.render(term, true, 0, 1);
    expect(pixels()).toBe(16 * 4);
    // A later DECSCUSR repaints the cursor cell on the next frame
    term.write('\x1b[6 q');
    live.r.render(term, false, 0, 1);
    expect(pixels()).toBe(4 * 30);
    const full = rasterRenderer(2, options);
    full.r.render(term, true, 0, 1);
    expect(live.shown()).toEqual(full.shown());
    term.free();
  });

  test(`the block cursor redraws the grapheme of its own screen row`, async () => {
    const engine = await loadEngine();
    const term = engine.createTerminal(COLS, ROWS, { scrollbackLines: 10000 });
    // Every row starts with a cluster of its own, the cursor on a combining one
    term.write(Array.from({ length: ROWS }, (_, i) => `${'abcdefgh'[i]}́̂ ${i}`).join('\r\n'));
    term.write('\x1b[3;1H');
    const accent = '#00ff01';
    const live = rasterRenderer(2, { theme: { cursorAccent: accent } });
    live.r.render(term, true, 0, 1);
    // The cursor draws its character in the accent colour
    const accented = new Set(
      live
        .shown()
        .filter((p) => p.startsWith(`${accent} `))
        .map((p) => p.slice(p.lastIndexOf(' ') + 1)),
    );
    expect([...accented]).toEqual([screenText(term, 2, 0)]);
    expect([...accented][0]).toBe('ć̂');
    live.r.dispose();
    term.free();
  });

  test('the blink hides and shows the cursor on the frames after each 530 ms tick', async () => {
    const term = await writtenTerminal();
    const clock = new ManualClock();
    const live = rasterRenderer(2, {}, ROWS, clock.now);
    // The engine reports a blinking cursor (DECSCUSR 1)
    term.write('\x1b[1 q');
    live.r.render(term, true, 0, 1);
    const shown = live.shown();
    const version = live.r.visibleArea.version;
    clock.advance(CURSOR_BLINK_INTERVAL_MS);
    live.r.render(term, false, 0, 1);
    expect(live.r.visibleArea.version).toBeGreaterThan(version);
    expect(live.shown()).not.toEqual(shown);
    clock.advance(CURSOR_BLINK_INTERVAL_MS);
    live.r.render(term, false, 0, 1);
    expect(live.shown()).toEqual(shown);
    // A steady cursor stays
    term.write('\x1b[2 q');
    live.r.render(term, false, 0, 1);
    clock.advance(CURSOR_BLINK_INTERVAL_MS);
    live.r.render(term, false, 0, 1);
    expect(live.shown()).toEqual(shown);
    live.r.dispose();
    term.free();
  });
});
