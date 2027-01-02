import { describe, expect, test } from 'bun:test';
import { DEFAULT_THEME } from '../../terminal/render/default-theme';
import type { PaintSettings } from '../../terminal/render/renderable';
import { ROW_INVALID, ROW_JOINED } from '../../terminal/render/row-band';
import { ScrollbarPainter } from '../../terminal/render/scrollbar-painter';
import { recordingContext } from '../support/recording-context';

const settings: PaintSettings = {
  fontSize: 15,
  fontFamily: 'mono',
  metrics: { width: 8, height: 20, baseline: 14 },
  theme: DEFAULT_THEME,
  devicePixelRatio: 2,
};

/** A painter over a 200 CSS px wide canvas at ratio 2. */
function painter() {
  const counter = { draws: 0 };
  const canvas = { width: 400 } as HTMLCanvasElement;
  return { p: new ScrollbarPainter(canvas, settings, counter), counter };
}

describe('ScrollbarPainter.paint', () => {
  test('clears its column over the rows in view, then draws the track and thumb', () => {
    const { p, counter } = painter();
    const { ctx, calls } = recordingContext();
    // 5 rows in view from canvas row 2, 15 lines of scrollback, scrolled up 3, at half opacity
    p.paint(ctx, 3, 15, 5, 0.5, 2);
    expect(calls).toEqual([
      'clearRect(186,40,14,100)',
      `fillStyle=${DEFAULT_THEME.background}`,
      'fillRect(186,40,14,100)',
      'fillStyle=rgba(128, 128, 128, 0.05)',
      'fillRect(188,44,8,92)',
      'fillStyle=rgba(128, 128, 128, 0.25)',
      'fillRect(188,99.2,8,23)',
    ]);
    expect(counter.draws).toBe(1);
  });

  test.each([
    ['fully transparent', 3, 15, 0],
    ['without scrollback', 0, 0, 1],
  ])('%s, it only clears its column', (_name, viewportY, scrollback, opacity) => {
    const { p } = painter();
    const { ctx, calls } = recordingContext();
    p.paint(ctx, viewportY, scrollback, 5, opacity, 0);
    expect(calls.length).toBe(3);
  });

  test('at the bottom the thumb is fainter', () => {
    const { p } = painter();
    const { ctx, calls } = recordingContext();
    p.paint(ctx, 0, 15, 5, 1, 0);
    expect(calls).toContain('fillStyle=rgba(128, 128, 128, 0.3)');
  });
});

describe('ScrollbarPainter.moveTo', () => {
  const invalid = (s: Uint8Array) => [...s.keys()].filter((k) => s[k] === ROW_INVALID);
  /** Moves `p` to `view` with 4 rows in view, and returns the rows that are then invalid. */
  const move = (p: ScrollbarPainter, view: number | null, origin = 5) => {
    const state = new Uint8Array(10).fill(ROW_JOINED);
    p.moveTo(state, origin, view, 4);
    return invalid(state);
  };

  test('invalidates the rows the old scrollbar covered that the new one does not', () => {
    const { p } = painter();
    // Rows 2 to 5
    expect(move(p, 3)).toEqual([]);
    // Same rows: nothing
    expect(move(p, 3)).toEqual([]);
    // Two rows down: the two it left
    expect(move(p, 1)).toEqual([2, 3]);
    // Dropped: every row it covered
    expect(move(p, null)).toEqual([4, 5, 6, 7]);
    expect(move(p, null)).toEqual([]);
  });

  test('follows a copied scroll', () => {
    const { p } = painter();
    move(p, 3);
    expect(move(p, 3, 8)).toEqual([]);
    // Two rows up on the screen, all of it three rows further down the canvas
    expect(move(p, 5, 6)).toEqual([5, 6]);
    move(p, null);
    expect(move(p, 1, 8)).toEqual([]);
  });
});
