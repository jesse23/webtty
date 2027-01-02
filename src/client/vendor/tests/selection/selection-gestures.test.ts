import { describe, expect, test } from 'bun:test';
import type { ScreenCell, ScreenRange } from '../../engine/engine-types';
import { AUTO_SCROLL_INTERVAL_MS } from '../../terminal/selection/auto-scroll';
import {
  CELL,
  fire,
  type SelectionFixtureOptions,
  selectionFixture,
} from '../support/selection-fixture';

// SelectionManager's mouse gestures over a fake engine: drags inside and outside the
// canvas, the auto-scroll that extends a drag, multi-clicks, outside clicks and teardown.
// The view starts at screen row 20 of 44, and the selected text names the two ends.

interface GestureOptions extends Pick<SelectionFixtureOptions, 'copyOnSelect' | 'scrollOffset'> {
  appTakes?: boolean;
  /** What a double or triple click selects. */
  range?: ScreenRange;
}

/** A 10x4 grid at client (100, 50) that scrolls; `clicks` logs the engine's selection calls. */
function gestures(options: GestureOptions = {}) {
  const clicks: string[] = [];
  const select = (name: string) => (at: ScreenCell) => {
    clicks.push(`${name} ${at.col},${at.row}`);
    return options.range ?? null;
  };
  const engine = {
    cols: 10,
    rows: 4,
    getDimensions: () => ({ cols: 10, rows: 4 }),
    getScrollbackLength: () => 40,
    hasMouseTracking: () => options.appTakes ?? false,
    selectWord: select('word'),
    selectLine: select('line'),
    selectOutput: select('output'),
    selectionText: (a: ScreenCell, b: ScreenCell) => `${a.col},${a.row} to ${b.col},${b.row}`,
  };
  const scrolled = () => f.scrolls.reduce((sum, lines) => sum + lines, 0);
  const f: ReturnType<typeof selectionFixture> = selectionFixture(engine, {
    ...options,
    origin: { left: 100, top: 50 },
    viewportY: () => 20 - scrolled(),
  });
  return {
    ...f,
    engine,
    clicks,
    /** The two ends, also of a press that is no drag yet. */
    ends: () => f.m.getSelection(),
    pressPending: () => f.m.getSelectionRange() !== null && !f.m.hasSelection(),
  };
}

type Gestures = ReturnType<typeof gestures>;

/** A press at cell (col, row) of the canvas. */
const press = (t: Gestures, col: number, row: number, init: object = {}) =>
  fire(t.canvas, 'mousedown', { button: 0, offsetX: col * 8 + 1, offsetY: row * 16 + 4, ...init });

/** A move over the document at a client position. */
const moveTo = (t: Gestures, clientX: number, clientY: number) =>
  fire(t.doc, 'mousemove', { clientX, clientY });

describe('SelectionManager press and drag', () => {
  test('a left press focuses the container and anchors a pending selection', () => {
    const t = gestures();
    press(t, 2, 1);
    expect(t.canvas.parentElement.focused).toBe(1);
    expect(t.pressPending()).toBe(true);
    expect(t.ends()).toBe('2,21 to 2,21');
  });

  test('a right press does nothing; a press the app takes focuses but selects nothing', () => {
    const right = gestures();
    press(right, 2, 1, { button: 2 });
    expect(right.canvas.parentElement.focused).toBe(0);
    expect(right.ends()).toBe('');
    const app = gestures({ appTakes: true });
    press(app, 2, 1);
    expect(app.canvas.parentElement.focused).toBe(1);
    expect(app.ends()).toBe('');
  });

  test('a new press clears the selection there was', () => {
    const t = gestures();
    press(t, 0, 0);
    fire(t.canvas, 'mousemove', { offsetX: 40, offsetY: 4 });
    fire(t.doc, 'mouseup');
    expect(t.m.hasSelection()).toBe(true);
    press(t, 3, 2);
    expect(t.pressPending()).toBe(true);
    expect(t.ends()).toBe('3,22 to 3,22');
  });

  test('a canvas move under half a cell is ignored; past it the end follows', () => {
    const t = gestures();
    press(t, 0, 0);
    fire(t.canvas, 'mousemove', { offsetX: 4, offsetY: 4 });
    expect(t.pressPending()).toBe(true);
    fire(t.canvas, 'mousemove', { offsetX: 33, offsetY: 36 });
    expect(t.pressPending()).toBe(false);
    expect(t.ends()).toBe('0,20 to 4,22');
    // Once a drag, small moves count
    fire(t.canvas, 'mousemove', { offsetX: 34, offsetY: 4 });
    expect(t.ends()).toBe('0,20 to 4,20');
  });

  test('a drag that comes back to where it began follows the pointer there', () => {
    const t = gestures();
    press(t, 2, 1);
    fire(t.canvas, 'mousemove', { offsetX: 6 * 8 + 1, offsetY: 20 });
    fire(t.canvas, 'mousemove', { offsetX: 2 * 8 + 1, offsetY: 20 });
    expect(t.m.hasSelection()).toBe(true);
    expect(t.ends()).toBe('2,21 to 2,21');
  });

  test('a canvas move with no press does nothing', () => {
    const t = gestures();
    fire(t.canvas, 'mousemove', { offsetX: 40, offsetY: 40 });
    moveTo(t, 0, 0);
    fire(t.doc, 'mouseup');
    expect(t.ends()).toBe('');
    expect(t.clock.pending.timers).toBe(0);
  });

  test('a release after a drag copies the selection; a click without a drag clears it', () => {
    const dragged = gestures({ copyOnSelect: true });
    press(dragged, 0, 0);
    fire(dragged.canvas, 'mousemove', { offsetX: 40, offsetY: 4 });
    expect(dragged.writes).toEqual([]);
    fire(dragged.doc, 'mouseup');
    expect(dragged.writes).toEqual(['0,20 to 5,20']);
    const clicked = gestures({ copyOnSelect: true });
    press(clicked, 0, 0);
    fire(clicked.doc, 'mouseup');
    expect(clicked.ends()).toBe('');
    expect(clicked.writes).toEqual([]);
  });

  test('a drag near the bottom edge scrolls and extends to the last visible cell', () => {
    const t = gestures();
    press(t, 0, 0);
    fire(t.canvas, 'mousemove', { offsetX: 40, offsetY: 60 });
    t.clock.advance(AUTO_SCROLL_INTERVAL_MS);
    expect(t.scrolls).toEqual([3]);
    expect(t.ends()).toBe('0,20 to 9,26');
    // Back in the middle the scrolling stops
    fire(t.canvas, 'mousemove', { offsetX: 40, offsetY: 32 });
    expect(t.clock.pending.timers).toBe(0);
  });

  test('a press counts its rows from where a smooth scroll shows row 0', () => {
    const t = gestures({ scrollOffset: 6 });
    press(t, 2, 1);
    expect(t.ends()).toBe('2,20 to 2,20');
    // Above row 0 the nearest row is taken
    press(t, 2, 0);
    expect(t.ends()).toBe('2,20 to 2,20');
    press(t, 2, 1, { offsetY: CELL.height + 6 });
    expect(t.ends()).toBe('2,21 to 2,21');
  });
});

describe('SelectionManager drags outside the canvas', () => {
  test('a drag above the canvas scrolls up and extends to the top-left visible cell', () => {
    const t = gestures();
    press(t, 5, 2);
    moveTo(t, 140, 10);
    t.clock.advance(AUTO_SCROLL_INTERVAL_MS * 2);
    expect(t.scrolls).toEqual([-3, -3]);
    expect(t.ends()).toBe('5,22 to 0,14');
  });

  test('a drag beside the canvas follows the pointer clamped to its edge, without scrolling', () => {
    const t = gestures();
    press(t, 5, 2);
    moveTo(t, 400, 70);
    expect(t.clock.pending.timers).toBe(0);
    expect(t.ends()).toBe('5,22 to 9,21');
    moveTo(t, 0, 70);
    expect(t.ends()).toBe('5,22 to 0,21');
    // On the bottom edge itself, which is the last row, not one below it
    moveTo(t, 400, 114);
    expect(t.ends()).toBe('5,22 to 9,23');
  });

  test('a document move inside the canvas or under the threshold changes nothing', () => {
    const t = gestures();
    press(t, 5, 2);
    // Over the press point (client 141, 86): under the threshold
    moveTo(t, 142, 86);
    expect(t.pressPending()).toBe(true);
    // Inside the canvas: the canvas's own mousemove handles it
    moveTo(t, 170, 100);
    expect(t.pressPending()).toBe(false);
    expect(t.ends()).toBe('5,22 to 5,22');
  });

  test('leaving the canvas mid-drag scrolls toward that side; entering it stops', () => {
    const t = gestures();
    fire(t.canvas, 'mouseleave', { clientY: 0 });
    expect(t.clock.pending.timers).toBe(0);
    press(t, 5, 2);
    fire(t.canvas, 'mouseleave', { clientY: 80 });
    expect(t.clock.pending.timers).toBe(0);
    fire(t.canvas, 'mouseleave', { clientY: 200 });
    t.clock.advance(AUTO_SCROLL_INTERVAL_MS);
    expect(t.scrolls).toEqual([3]);
    fire(t.canvas, 'mouseenter');
    expect(t.clock.pending.timers).toBe(0);
    fire(t.canvas, 'mouseleave', { clientY: 0 });
    fire(t.doc, 'mouseup');
    expect(t.clock.pending.timers).toBe(0);
  });

  test('a new engine during a drag ends the drag and its auto-scroll', () => {
    const t = gestures();
    press(t, 2, 1);
    moveTo(t, 130, 50 + 4 * 16 + 20);
    expect(t.clock.pending.timers).toBe(1);
    t.m.engineReplaced(t.engine);
    expect(t.clock.pending.timers).toBe(0);
    expect(t.ends()).toBe('');
  });

  test('clearing the selection during a drag ends the drag and its auto-scroll', () => {
    const t = gestures();
    press(t, 5, 2);
    moveTo(t, 140, 200);
    t.m.clearSelection();
    t.clock.advance(AUTO_SCROLL_INTERVAL_MS);
    expect(t.scrolls).toEqual([]);
    expect(t.clock.pending.timers).toBe(0);
    moveTo(t, 400, 70);
    expect(t.ends()).toBe('');
  });
});

describe('SelectionManager clicks', () => {
  const word: ScreenRange = { start: { col: 1, row: 20 }, end: { col: 4, row: 20 } };

  test('a double click selects the range the engine gives and copies it', () => {
    const t = gestures({ range: word });
    fire(t.canvas, 'click', { detail: 2, offsetX: 17, offsetY: 4 });
    expect(t.clicks).toEqual(['word 2,20']);
    expect(t.ends()).toBe('1,20 to 4,20');
    const copies = gestures({ range: word, copyOnSelect: true });
    fire(copies.canvas, 'click', { detail: 2, offsetX: 17, offsetY: 4 });
    expect(copies.writes).toEqual(['1,20 to 4,20']);
  });

  test('a single click, a click the app takes, or no range selects nothing', () => {
    const single = gestures({ range: word });
    fire(single.canvas, 'click', { detail: 1, offsetX: 17, offsetY: 4 });
    const app = gestures({ range: word, appTakes: true });
    fire(app.canvas, 'click', { detail: 3, offsetX: 17, offsetY: 4 });
    const none = gestures();
    fire(none.canvas, 'click', { detail: 3, offsetX: 17, offsetY: 4 });
    expect([single, app, none].map((t) => t.ends())).toEqual(['', '', '']);
    expect([single, app, none].map((t) => t.clicks)).toEqual([[], [], ['line 2,20']]);
  });

  test('a click outside the canvas clears the selection', () => {
    const t = gestures({ range: word });
    fire(t.canvas, 'click', { detail: 2, offsetX: 17, offsetY: 4 });
    const elsewhere = {};
    fire(t.doc, 'mousedown', { target: elsewhere });
    fire(t.doc, 'click', { target: elsewhere });
    expect(t.ends()).toBe('');
  });

  test('a click inside the canvas, or ending a drag begun inside, keeps the selection', () => {
    const t = gestures({ range: word });
    fire(t.canvas, 'click', { detail: 2, offsetX: 17, offsetY: 4 });
    fire(t.doc, 'mousedown', { target: t.canvas });
    fire(t.doc, 'click', { target: {} });
    const inner = {};
    t.canvas.inside.add(inner);
    fire(t.doc, 'mousedown', { target: {} });
    fire(t.doc, 'click', { target: inner });
    expect(t.ends()).toBe('1,20 to 4,20');
  });

  test('an outside click during a drag clears nothing', () => {
    const t = gestures();
    press(t, 0, 0);
    fire(t.doc, 'click', { target: {} });
    expect(t.pressPending()).toBe(true);
    fire(t.canvas, 'mousemove', { offsetX: 40, offsetY: 4 });
    fire(t.doc, 'click', { target: {} });
    expect(t.ends()).toBe('0,20 to 5,20');
  });
});

describe('SelectionManager gesture teardown', () => {
  test('removes every canvas and document listener and stops scrolling, once (ADR 065)', () => {
    const t = gestures();
    expect(t.doc.added.map((r) => r.type)).toEqual(['mousemove', 'mousedown', 'mouseup', 'click']);
    press(t, 0, 0);
    moveTo(t, 140, 200);
    expect(t.clock.pending.timers).toBe(1);
    t.m.dispose();
    expect(t.clock.pending.timers).toBe(0);
    for (const target of [t.doc, t.canvas]) {
      expect(target.active).toEqual([]);
      // The store removes them newest first
      expect([...target.removed].reverse()).toEqual(target.added);
    }
    t.m.dispose();
    expect(t.doc.removed.length + t.canvas.removed.length).toBe(9);
  });
});
