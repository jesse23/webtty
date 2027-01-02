import { afterEach, beforeAll, beforeEach, describe, expect, test } from 'bun:test';
import type { EngineTerminal, TerminalEngine } from '../../engine/engine-types';
import { terminalContext } from '../../test-support/fake-terminal-context';
import { ManualClock } from '../../test-support/manual-clock';
import { RecordingTarget } from '../../test-support/recording-target';
import { loadEngine } from '../../test-support/wasm';
import type { RendererView } from '../terminal-context';
import { LinkHover, mouseCursorFor } from './link-hover';

// The link under the mouse: its hover, throttled to one lookup per 16 ms, and its click, on
// a recording container, a hand-run clock and a real engine.

let engine: TerminalEngine;
beforeAll(async () => {
  engine = await loadEngine();
});

const open: EngineTerminal[] = [];
afterEach(() => {
  for (const term of open.splice(0)) term.free();
});

/** An engine terminal of the grid's 30 x 4 with `output` in it; `log` records the rows read. */
function screen(output = '', log: string[] = []): EngineTerminal {
  const term = engine.createTerminal(30, 4);
  open.push(term);
  term.write(output);
  const rowAt = term.rowAt.bind(term);
  term.rowAt = (row) => {
    log.push(`row ${row}`);
    return rowAt(row);
  };
  return term;
}

/** A link over columns 2-5 of row 1. */
const LINK = '\r\n  \x1b]8;;https://a.example/\x1b\\link\x1b]8;;\x1b\\';

interface Options {
  engine?: Partial<EngineTerminal>;
  dragging?: boolean;
  /** How far row 0 is below the canvas top, in px. */
  scrollOffset?: number;
}

/**
 * Link hover on an 8 x 16 px cell grid of 30 x 4 at the client origin, attached to a
 * recording container; `log` collects what it does to the terminal.
 */
function hoverOn(options: Options = {}) {
  const log: string[] = [];
  const clock = new ManualClock();
  const container = Object.assign(new RecordingTarget('container'), {
    style: { cursor: '' },
    getBoundingClientRect: () => ({ left: 0, top: 0, right: 240, bottom: 64 }),
  });
  const canvas = { style: { cursor: '' }, getBoundingClientRect: () => ({ left: 0, top: 0 }) };
  const renderer: Partial<RendererView> = {
    scrollOffset: options.scrollOffset ?? 0,
    getMetrics: () => ({ width: 8, height: 16 }),
    setHoveredLinkRange: (range) => void log.push(`underline ${JSON.stringify(range)}`),
  };
  const terminal = terminalContext({
    element: container,
    canvas,
    renderer,
    engine: options.engine ?? {
      getScrollbackLength: () => 0,
      rowAt: () => null,
    },
    cols: 30,
    rows: 4,
  });
  const scrollbar = {
    drag: () => {
      if (!options.dragging) return false;
      log.push('drag');
      return true;
    },
  };
  const controller = new LinkHover(terminal, scrollbar, clock);
  const move = (clientX: number, clientY: number) =>
    container.dispatch({ type: 'mousemove', clientX, clientY } as unknown as Event);
  return { controller, container, clock, log, canvas, move };
}

describe('mouseCursorFor', () => {
  test('uses the default arrow when no link is hovered', () => {
    expect(mouseCursorFor(undefined)).toBe('default');
  });

  test('uses the pointer over a link', () => {
    expect(mouseCursorFor({ url: 'https://example.com', startCol: 0, endCol: 18 })).toBe('pointer');
  });
});

describe('LinkHover listeners', () => {
  test('adds its three listeners in their order; dispose removes them, once', () => {
    const { controller, container } = hoverOn();
    expect(container.added.map((r) => r.type)).toEqual(['mousemove', 'mouseleave', 'click']);
    controller.dispose();
    expect(container.active).toEqual([]);
    expect(container.removed).toHaveLength(3);
    controller.dispose();
    expect(container.removed).toHaveLength(3);
  });

  test('dispose drops a throttled move', () => {
    const log: string[] = [];
    const t = hoverOn({ engine: screen('', log) });
    t.move(1, 1);
    t.move(1, 17);
    expect(t.clock.pending.timers).toBe(1);
    t.controller.dispose();
    expect(t.clock.pending.timers).toBe(0);
    t.clock.advance(100);
    expect(log).toEqual(['row 0']);
  });
});

describe('LinkHover hover', () => {
  test('looks a link up at once, then at most once per 16 ms, for the last move', () => {
    const log: string[] = [];
    const t = hoverOn({ engine: screen('', log) });
    t.move(1, 1);
    t.move(1, 17);
    t.move(1, 33);
    expect(log).toEqual(['row 0']);
    t.clock.advance(15);
    expect(log).toEqual(['row 0']);
    t.clock.advance(1);
    expect(log).toEqual(['row 0', 'row 2']);
    t.clock.advance(16);
    t.move(1, 49);
    expect(log).toEqual(['row 0', 'row 2', 'row 3']);
  });

  test('a scrollbar drag takes the move: no link is looked up', () => {
    const log: string[] = [];
    const dragging = hoverOn({ engine: screen('', log), dragging: true });
    dragging.move(1, 1);
    expect(dragging.log).toEqual(['drag']);
    expect(log).toEqual([]);
  });

  test('a link gets the pointer and its underline; leaving it or the container clears them', () => {
    const t = hoverOn({ engine: screen(LINK) });
    const cursors = () => [t.container.style.cursor, t.canvas.style.cursor];
    const underline = 'underline {"startCol":2,"startRow":1,"endCol":5,"endRow":1}';
    t.move(17, 1);
    // No link yet: nothing is touched
    expect([cursors(), t.log]).toEqual([['', ''], []]);
    t.clock.advance(16);
    t.move(17, 17);
    expect([cursors(), t.log]).toEqual([['pointer', 'pointer'], [underline]]);
    t.clock.advance(16);
    t.move(49, 17);
    expect([cursors(), t.log.at(-1)]).toEqual([['default', 'default'], 'underline null']);
    t.clock.advance(16);
    t.move(17, 17);
    expect([cursors(), t.log.at(-1)]).toEqual([['pointer', 'pointer'], underline]);
    t.container.dispatch({ type: 'mouseleave' });
    expect([cursors(), t.log.at(-1)]).toEqual([['default', 'default'], 'underline null']);
  });

  test('with a part of a row scrolled it is the row under the pointer that counts (ADR 043)', () => {
    const t = hoverOn({ engine: screen(LINK), scrollOffset: 6 });
    // Row 1 is at 22 to 38 px
    t.move(17, 20);
    expect(t.log).toEqual([]);
    t.clock.advance(16);
    t.move(17, 36);
    expect(t.log).toEqual(['underline {"startCol":2,"startRow":1,"endCol":5,"endRow":1}']);
  });

  test('a link on a row out of view, under the padding, gets no underline', () => {
    const t = hoverOn({ engine: screen(`${LINK}\r\n\r\n\r\n`) });
    // One row of scrollback, then the link on row 0: the pointer one row above it finds none,
    // and below the grid there is no row
    t.move(17, 1);
    expect(t.log).toEqual(['underline {"startCol":2,"startRow":0,"endCol":5,"endRow":0}']);
    const above = hoverOn({ engine: screen(`${LINK}\r\n\r\n\r\n\r\n`) });
    above.move(17, -1);
    expect(above.container.style.cursor).toBe('pointer');
    expect(above.log).toEqual(['underline null']);
  });

  // The engine's hyperlink_id is a 1-bit "has a link" flag, so every OSC 8 cell carries
  // the same value: the hover is the hovered link's range, never an id.
  test('hovering an OSC 8 link gives the renderer that link range only', () => {
    const first = '\x1b]8;;https://a/\x1b\\first\x1b]8;;\x1b\\\r\n';
    const second = 'xx \x1b]8;;https://b/\x1b\\second\x1b]8;;\x1b\\';
    const t = hoverOn({ engine: screen(first + second) });
    // Over "second", on row 1
    t.move(5 * 8 + 1, 16 + 1);
    expect(t.log).toEqual(['underline {"startCol":3,"startRow":1,"endCol":8,"endRow":1}']);
  });
});

describe('LinkHover clicks', () => {
  const g = globalThis as Record<string, unknown>;
  const saved = g.window;
  let opened: unknown[][];
  beforeEach(() => {
    opened = [];
    g.window = { open: (...args: unknown[]) => opened.push(args) };
  });
  afterEach(() => {
    g.window = saved;
  });

  /** Clicks at a cell of row 1 with `mods`; whether the click was cancelled. */
  function click(output: string, mods: object = {}): boolean {
    let cancelled = false;
    hoverOn({ engine: screen(output) }).container.dispatch({
      type: 'click',
      clientX: 17,
      clientY: 17,
      ctrlKey: false,
      metaKey: false,
      ...mods,
      preventDefault: () => {
        cancelled = true;
      },
    } as unknown as Event);
    return cancelled;
  }

  test.each([
    ['a hyperlink', LINK, 'https://a.example/'],
    ['a URL', '\r\nhttps://b.example', 'https://b.example'],
  ])(
    '%s opens in a new tab only with Ctrl or Cmd held, and cancels that click',
    (_, output, url) => {
      expect(click(output)).toBe(false);
      expect(opened).toEqual([]);
      expect(click(output, { ctrlKey: true })).toBe(true);
      expect(click(output, { metaKey: true })).toBe(true);
      expect(opened).toEqual([
        [url, '_blank', 'noopener,noreferrer'],
        [url, '_blank', 'noopener,noreferrer'],
      ]);
    },
  );

  test('a click on no link does nothing', () => {
    expect(click('', { ctrlKey: true })).toBe(false);
    expect(opened).toEqual([]);
  });
});
