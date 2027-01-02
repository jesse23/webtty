import { afterEach, beforeAll, beforeEach, describe, expect, test } from 'bun:test';
import { ManualClock } from '../../../test-support/manual-clock';
import { RecordingTarget } from '../../../test-support/recording-target';
import type { EngineTerminal, TerminalEngine } from '../../engine/engine-types';
import {
  type MenuSelection,
  MouseController,
  type MouseTargets,
} from '../../terminal/core/mouse-controller';
import type { RendererView } from '../../terminal/core/terminal-context';
import type { RightClickBehavior } from '../../terminal/mouse-route';
import { terminalContext } from '../support/fake-terminal-context';
import { loadEngine } from '../support/wasm';

// The terminal's mouse: the link hover, throttled to one lookup per 16 ms, link clicks,
// the mouse report encoder (ADR 049) and the right-click route (ADR 051), on a recording
// container, a hand-run clock and, where the engine matters, a real one.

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
  selection?: MenuSelection;
  rightClickBehavior?: RightClickBehavior;
  dragging?: boolean;
  /** How far row 0 is below the canvas top, in px. */
  scrollOffset?: number;
}

/**
 * A controller on an 8 x 16 px cell grid of 30 x 4 at the client origin, attached to a
 * recording container; `log` collects what it does to the host.
 */
function mouse(options: Options = {}) {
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
      hasMouseTracking: () => false,
      rowAt: () => null,
    },
    cols: 30,
    rows: 4,
    options: { rightClickBehavior: options.rightClickBehavior ?? 'contextMenu' },
  });
  const targets: MouseTargets = {
    selection: options.selection ?? ({} as MenuSelection),
    scrollbar: {
      drag: () => {
        if (!options.dragging) return false;
        log.push('drag');
        return true;
      },
    },
    requestPaste: () => log.push('paste'),
  };
  const controller = new MouseController(terminal, targets, clock);
  const move = (clientX: number, clientY: number) =>
    container.dispatch({ type: 'mousemove', clientX, clientY } as unknown as Event);
  return { controller, container, clock, log, canvas, move };
}

describe('MouseController listeners', () => {
  test('attach adds the six listeners in open() order; dispose removes them, once', () => {
    const { controller, container } = mouse();
    const rows = container.added.map((r) => `${r.type}${r.capture ? ' capture' : ''}`);
    expect(rows).toEqual([
      'mousemove',
      'mouseleave',
      'click',
      'mousedown capture',
      'keydown capture',
      'contextmenu capture',
    ]);
    controller.dispose();
    expect(container.active).toEqual([]);
    expect(container.removed).toHaveLength(6);
    controller.dispose();
    expect(container.removed).toHaveLength(6);
  });

  test('dispose drops a throttled move', () => {
    const log: string[] = [];
    const t = mouse({ engine: screen('', log) });
    t.move(1, 1);
    t.move(1, 17);
    expect(t.clock.pending.timers).toBe(1);
    t.controller.dispose();
    expect(t.clock.pending.timers).toBe(0);
    t.clock.advance(100);
    expect(log).toEqual(['row 0']);
  });
});

describe('MouseController link hover', () => {
  test('looks a link up at once, then at most once per 16 ms, for the last move', () => {
    const log: string[] = [];
    const t = mouse({ engine: screen('', log) });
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
    const dragging = mouse({ engine: screen('', log), dragging: true });
    dragging.move(1, 1);
    expect(dragging.log).toEqual(['drag']);
    expect(log).toEqual([]);
  });

  test('a link gets the pointer and its underline; leaving it or the container clears them', () => {
    const t = mouse({ engine: screen(LINK) });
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
    const t = mouse({ engine: screen(LINK), scrollOffset: 6 });
    // Row 1 is at 22 to 38 px
    t.move(17, 20);
    expect(t.log).toEqual([]);
    t.clock.advance(16);
    t.move(17, 36);
    expect(t.log).toEqual(['underline {"startCol":2,"startRow":1,"endCol":5,"endRow":1}']);
  });

  test('a link on a row out of view, under the padding, gets no underline', () => {
    const t = mouse({ engine: screen(`${LINK}\r\n\r\n\r\n`) });
    // One row of scrollback, then the link on row 0: the pointer one row above it finds none,
    // and below the grid there is no row
    t.move(17, 1);
    expect(t.log).toEqual(['underline {"startCol":2,"startRow":0,"endCol":5,"endRow":0}']);
    const above = mouse({ engine: screen(`${LINK}\r\n\r\n\r\n\r\n`) });
    above.move(17, -1);
    expect(above.container.style.cursor).toBe('pointer');
    expect(above.log).toEqual(['underline null']);
  });

  // The engine's hyperlink_id is a 1-bit "has a link" flag, so every OSC 8 cell carries
  // the same value: the hover is the hovered link's range, never an id.
  test('hovering an OSC 8 link gives the renderer that link range only', () => {
    const first = '\x1b]8;;https://a/\x1b\\first\x1b]8;;\x1b\\\r\n';
    const second = 'xx \x1b]8;;https://b/\x1b\\second\x1b]8;;\x1b\\';
    const t = mouse({ engine: screen(first + second) });
    // Over "second", on row 1
    t.move(5 * 8 + 1, 16 + 1);
    expect(t.log).toEqual(['underline {"startCol":3,"startRow":1,"endCol":8,"endRow":1}']);
  });
});

describe('MouseController link clicks', () => {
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
    mouse({ engine: screen(output) }).container.dispatch({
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

describe('MouseController encode', () => {
  test('encodes at the pointer cell in the app mode', async () => {
    const loaded = await loadEngine();
    const term = loaded.createTerminal(30, 4);
    term.write('\x1b[?1000h\x1b[?1006h');
    const report = {
      action: 'press',
      button: 'left',
      mods: 0,
      clientX: 8 * 6 + 1,
      clientY: 16 * 2 + 1,
      anyButtonPressed: false,
    } as const;
    expect(mouse({ engine: term }).controller.encode(report)).toBe('\x1b[<0;7;3M');
    term.free();
  });
});

describe('MouseController right-click', () => {
  // Every contextmenu goes through one handler: the app's right button cancels the menu,
  // and otherwise rightClickBehavior decides (ADR 051).
  async function setup(rightClickBehavior: RightClickBehavior) {
    const loaded = await loadEngine();
    const term = loaded.createTerminal(20, 2);
    term.write('hello');
    const calls: string[] = [];
    let selection = '';
    const t = mouse({
      engine: term,
      rightClickBehavior,
      selection: {
        getSelection: () => selection,
        copySelection: () => {
          calls.push(`copy ${selection}`);
          return true;
        },
        clearSelection: () => {
          calls.push('clear');
          selection = '';
        },
        prepareContextMenu: () => calls.push('menu'),
      },
    });
    t.log.length = 0;
    /** A right-click (press, then menu), or a keyboard menu; whether the menu was cancelled. */
    const menu = (opts: { shiftKey?: boolean; keyboard?: boolean } = {}) => {
      let cancelled = false;
      if (opts.keyboard) t.container.dispatch({ type: 'keydown' });
      else t.container.dispatch({ type: 'mousedown', button: 2, ctrlKey: false } as never);
      t.container.dispatch({
        type: 'contextmenu',
        button: opts.keyboard ? 0 : 2,
        shiftKey: opts.shiftKey ?? false,
        clientX: 1,
        clientY: 1,
        preventDefault: () => {
          cancelled = true;
        },
      } as unknown as Event);
      return cancelled;
    };
    return {
      menu,
      calls,
      pastes: () => t.log.filter((l) => l === 'paste').length,
      select: (text: string) => {
        selection = text;
      },
      track: (on: boolean) => term.write(on ? '\x1b[?1000h' : '\x1b[?1000l'),
      free: () => term.free(),
    };
  }

  test('contextMenu shows the menu; while the app tracks the mouse only Shift or the keyboard do', async () => {
    const t = await setup('contextMenu');
    expect(t.menu()).toBe(false);
    t.track(true);
    expect(t.menu()).toBe(true);
    expect(t.menu({ shiftKey: true })).toBe(false);
    expect(t.menu({ keyboard: true })).toBe(false);
    expect(t.calls).toEqual(['menu', 'menu', 'menu']);
    t.free();
  });

  test('copyPaste copies and clears a selection, or shows the menu without one', async () => {
    const t = await setup('copyPaste');
    expect(t.menu()).toBe(false);
    t.select('hello');
    expect(t.menu()).toBe(true);
    expect(t.calls).toEqual(['menu', 'copy hello', 'clear']);
    t.track(true);
    t.select('hello');
    expect(t.menu()).toBe(true);
    expect(t.calls.length).toBe(3);
    t.free();
  });

  test('paste asks for a paste with no menu; none does nothing', async () => {
    const p = await setup('paste');
    expect(p.menu()).toBe(true);
    p.track(true);
    expect(p.menu()).toBe(true);
    expect(p.menu({ shiftKey: true })).toBe(true);
    expect(p.pastes()).toBe(2);
    p.free();
    const n = await setup('none');
    expect(n.menu()).toBe(true);
    expect(n.menu({ keyboard: true })).toBe(true);
    expect(n.calls).toEqual([]);
    expect(n.pastes()).toBe(0);
    n.free();
  });
});
