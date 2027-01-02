import { describe, expect, test } from 'bun:test';
import { CanvasRenderer } from '../../terminal/renderer';
import { FAKE_GLYPH, fakeContext2d } from '../support/fake-canvas';
import { rasterCanvas } from '../support/raster-canvas';
import {
  COLS,
  previousFrame,
  ROWS,
  rasterRenderer,
  windowAt,
  writtenTerminal,
} from '../support/renderer-harness';
import { loadEngine } from '../support/wasm';

// The facade: options and deps, the frame's stale and resize triggers, the getters and
// teardown. What it paints is tested with the painters in render/.

/** A fake window whose ratio can change, with the media query listener the watch arms. */
function ratioWindow(ratio: number) {
  const listeners = new Set<() => void>();
  const win = {
    devicePixelRatio: ratio,
    matchMedia: () => ({
      addEventListener: (_type: string, listener: () => void) => listeners.add(listener),
      removeEventListener: (_type: string, listener: () => void) => listeners.delete(listener),
    }),
  };
  const change = (next: number) => {
    win.devicePixelRatio = next;
    for (const listener of [...listeners]) {
      listeners.delete(listener);
      listener();
    }
  };
  return { win: win as unknown as Window, change, listeners };
}

/** A document that makes raster canvases, the first being the one the renderer draws on. */
function rasterDocument() {
  const created: ReturnType<typeof rasterCanvas>[] = [];
  const document = {
    createElement: () => {
      const canvas = rasterCanvas();
      created.push(canvas);
      return canvas.canvas;
    },
  } as unknown as Document;
  return { document, created };
}

describe('CanvasRenderer', () => {
  test('visibleArea.version moves when the canvas is drawn on and not on an idle frame', async () => {
    const term = await writtenTerminal();
    const live = rasterRenderer(2);
    live.r.render(term, true, 0, 0);
    live.r.render(term, false, 0, 0);
    const idle = live.r.visibleArea.version;
    // Nothing changed: the edge strips may skip their copy.
    live.r.render(term, false, 0, 0);
    expect(live.r.visibleArea.version).toBe(idle);
    // Output, and a scroll, draw on the canvas.
    term.write('more output\r\n');
    live.r.render(term, false, 0, 0);
    const afterOutput = live.r.visibleArea.version;
    expect(afterOutput).toBeGreaterThan(idle);
    live.r.render(term, false, 3, 0);
    expect(live.r.visibleArea.version).toBeGreaterThan(afterOutput);
    term.free();
  });

  test(`an offset set for a taller cell shows at most a line`, async () => {
    const term = await writtenTerminal();
    const live = rasterRenderer(2);
    const h = live.r.getMetrics().height;
    live.r.setScrollOffset(h + 6);
    live.r.render(term, true, 3, 0);
    expect(live.r.scrollOffset).toBe(h - 0.5);
    expect(live.shown()).toEqual(previousFrame(term, 3, h - 0.5, 2));
    term.free();
  });

  test(`no offset is shown over the oldest line`, async () => {
    const term = await writtenTerminal();
    const live = rasterRenderer(2);
    live.r.setScrollOffset(5);
    live.r.render(term, true, term.getScrollbackLength(), 0);
    expect(live.r.scrollOffset).toBe(0);
    term.free();
  });

  test.each([
    ['setFontSize', (r: CanvasRenderer) => r.setFontSize(20), '20px monospace'],
    ['setFontFamily', (r: CanvasRenderer) => r.setFontFamily('serif'), '15px serif'],
    ['remeasureFont', (r: CanvasRenderer) => r.remeasureFont(), '15px monospace'],
  ])('%s marks every row stale for the next frame', async (_name, change, font) => {
    const term = await writtenTerminal();
    const live = rasterRenderer(1);
    live.r.render(term, true, 0, 0);
    const before = live.drawn.length;
    live.r.render(term, false, 0, 0);
    expect(live.drawn.length).toBe(before);
    change(live.r);
    live.r.render(term, false, 0, 0);
    expect(live.drawn.length - before).toBe(ROWS);
    expect(live.shown().some((p) => p.includes(` ${font} `))).toBe(true);
    term.free();
  });

  test('clear blanks the canvas and the next frame repaints every row', async () => {
    const term = await writtenTerminal();
    const live = rasterRenderer(1);
    live.r.render(term, true, 0, 0);
    const shown = live.shown();
    const version = live.r.visibleArea.version;
    live.r.clear();
    expect(live.r.visibleArea.version).toBeGreaterThan(version);
    expect(new Set(live.shown())).toEqual(new Set(['#1e1e1e']));
    live.r.render(term, false, 0, 0);
    expect(live.shown()).toEqual(shown);
    term.free();
  });

  // Output keeps a scrolled-back view on its text (ADR 066): a redraw in place repaints the
  // rows it changed (the erased row, and the rows the cursor left and entered) and the rows
  // their run draws, not the whole view
  test.each([
    ['above the screen paints no row', 20, 0],
    ['over five screen rows paints those rows only', 3, 5],
  ])('a redraw in place under a view %s', async (_name, view, painted) => {
    const term = await writtenTerminal();
    const live = rasterRenderer(1);
    live.r.render(term, true, view, 0);
    live.r.render(term, false, view, 0);
    const before = live.drawn.length;
    term.write('\x1b[2;1H\x1b[2Kspinner');
    live.r.render(term, false, view, 0);
    // Blood does not call the rows the cursor left and entered changed (ADR 079)
    const rows = Math.min(painted, 3);
    expect(live.drawn.length - before).toBe(rows);
    expect(live.shown()).toEqual(previousFrame(term, view, 0, 1));
    term.free();
  });

  test('a change of the first row repaints the end of the row above as well', async () => {
    const term = (await loadEngine()).createTerminal(COLS, ROWS, { scrollbackLines: 100 });
    // A wide character that does not fit a red row, which then is the last in the scrollback
    term.write(`\x1b[41m${'x'.repeat(COLS - 1)}中\x1b[0m${'\r\n'.repeat(ROWS - 1)}`);
    const live = rasterRenderer(1);
    // Part of that row shows above the screen
    live.r.setScrollOffset(5);
    live.r.render(term, false, 0, 0);
    term.write('\x1b[Hx');
    live.r.render(term, false, 0, 0);
    expect(live.shown()).toEqual(previousFrame(term, 0, 5, 1));
    term.free();
  });

  test('a buffer that asks for a full redraw gets one', async () => {
    const term = await writtenTerminal();
    const live = rasterRenderer(1);
    live.r.render(term, true, 0, 0);
    const before = live.drawn.length;
    const full = new Proxy(term, {
      get: (t, k) => {
        if (k === 'needsFullRedraw') return () => true;
        const v = t[k as keyof typeof t];
        return typeof v === 'function' ? v.bind(t) : v;
      },
    });
    live.r.render(full, false, 0, 0);
    expect(live.drawn.length - before).toBe(ROWS);
    term.free();
  });

  test(`a restored context is repainted on the next frame`, async () => {
    const term = await writtenTerminal();
    for (const y of [6, 0]) {
      const live = rasterRenderer(2);
      live.r.render(term, true, 0, 1);
      live.r.render(term, false, y, 1);
      live.lose();
      live.r.render(term, false, y, 1);
      const full = rasterRenderer(2);
      full.r.render(term, true, y, 1);
      expect(live.shown()).toEqual(full.shown());
      // Disposed, it no longer listens
      live.r.dispose();
      live.lose();
      live.r.render(term, false, y, 1);
      expect(live.shown()).not.toEqual(full.shown());
    }
    term.free();
  });

  test('draws the scrollbar along the right edge while it shows', async () => {
    const term = await writtenTerminal();
    const live = rasterRenderer(1);
    live.r.render(term, true, 0, 0);
    const without = live.shown();
    live.r.render(term, true, 0, 1);
    const width = COLS * 8;
    const painted = live.shown().flatMap((pixel, i) => (pixel === without[i] ? [] : [i]));
    // It leaves 4 px free above and below
    expect(new Set(painted.map((i) => Math.floor(i / width))).size).toBe(ROWS * 15 - 8);
    expect(Math.min(...painted.map((i) => i % width))).toBeGreaterThan(width - 16);
    term.free();
  });

  test('a new font size gives a new cell', () => {
    const context = fakeContext2d();
    const glyph = () => ({ ...FAKE_GLYPH, width: Number.parseFloat(context.font) / 2 });
    Object.assign(context, { measureText: glyph });
    const canvas = Object.assign(rasterCanvas().canvas, { getContext: () => context });
    const document = { createElement: () => canvas } as unknown as Document;
    const element = { style: {} } as HTMLCanvasElement;
    const r = new CanvasRenderer(element, { fontSize: 10 }, { document, window: windowAt(1) });
    expect(r.getMetrics().width).toBe(5);
    r.setFontSize(20);
    expect(r.getMetrics().width).toBe(10);
  });

  test('sizes the element and the drawing canvas with its overscan rows', () => {
    const { document, created } = rasterDocument();
    const element = { style: {} } as HTMLCanvasElement;
    const r = new CanvasRenderer(element, { overscan: 3 }, { document, window: windowAt(2) });
    r.resize(COLS, ROWS);
    expect(r.getCanvas()).toBe(element);
    expect([r.charWidth, r.charHeight]).toEqual([8, 15]);
    expect(r.getMetrics()).toEqual({ width: 8, height: 15, baseline: 11 });
    expect(element.style.width).toBe(`${COLS * 8}px`);
    expect(element.style.height).toBe(`${ROWS * 15}px`);
    expect([element.width, element.height]).toEqual([0, 0]);
    const canvas = created[0].canvas;
    expect(canvas.style.height).toBe(`${(ROWS + 6) * 15}px`);
    expect([canvas.width, canvas.height]).toEqual([COLS * 8 * 2, (ROWS + 6) * 15 * 2]);
    expect(r.visibleArea.canvas).toBe(canvas);
  });

  test('follows the window ratio, rounded up, until disposed', async () => {
    const term = await writtenTerminal();
    const { document, created } = rasterDocument();
    const { win, change, listeners } = ratioWindow(1.5);
    const r = new CanvasRenderer({ style: {} } as HTMLCanvasElement, {}, { document, window: win });
    expect(r.devicePixelRatio).toBe(2);
    r.render(term, true, 0, 0);
    expect(created[0].canvas.width).toBe(COLS * 8 * 2);
    change(3);
    expect(r.devicePixelRatio).toBe(3);
    r.render(term, false, 0, 0);
    expect(created[0].canvas.width).toBe(COLS * 8 * 3);
    expect(listeners.size).toBe(1);
    r.dispose();
    expect(listeners.size).toBe(0);
    term.free();
  });

  test('dispose removes the drawing canvas and frees the scratch, once', () => {
    const { document, created } = rasterDocument();
    let removed = 0;
    const r = new CanvasRenderer(
      { style: {} } as HTMLCanvasElement,
      {},
      { document, window: windowAt(1) },
    );
    Object.assign(created[0].canvas, { remove: () => removed++ });
    created[1].canvas.height = 30;
    r.dispose();
    expect(removed).toBe(1);
    expect(created[1].canvas.height).toBe(0);
    r.dispose();
    expect(created[1].canvas.height).toBe(0);
  });

  test('a canvas without a 2D context throws', () => {
    const document = { createElement: () => ({ style: {}, dataset: {}, getContext: () => null }) };
    expect(
      () =>
        new CanvasRenderer(
          {} as HTMLCanvasElement,
          {},
          { document: document as unknown as Document, window: windowAt(1) },
        ),
    ).toThrow('2D rendering context');
  });
});
