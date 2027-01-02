// Derived from coder/ghostty-web lib/selection-manager.ts (MIT, see LICENSE and PROVENANCE.md in terminal/).
// Drag auto-scroll (object): while a selection drag is near or past the canvas's top or
// bottom edge, an interval scrolls the terminal and lets the drag extend the selection
// (ADR 061).

import type { ScreenCell } from '../../engine/engine-types';

/** How close to the canvas's top or bottom edge, in CSS pixels, a drag starts scrolling. */
export const AUTO_SCROLL_EDGE_PX = 30;
/** Lines scrolled per step. */
export const AUTO_SCROLL_LINES = 3;
/** Time between scroll steps, in ms. */
export const AUTO_SCROLL_INTERVAL_MS = 50;

/** -1 scrolls up into history, 1 down to newer rows, the sign `scrollLines` takes. */
export type ScrollDirection = -1 | 1;

/** The interval timers the auto-scroll runs on, injected so tests drive them by hand. */
export interface AutoScrollTimers {
  setInterval(run: () => void, ms: number): unknown;
  clearInterval(id: unknown): void;
}

/** Which way a drag at `offsetY` on a canvas `height` pixels high scrolls, or 0 for none. */
export function edgeDirection(offsetY: number, height: number): ScrollDirection | 0 {
  if (offsetY < AUTO_SCROLL_EDGE_PX) return -1;
  if (offsetY > height - AUTO_SCROLL_EDGE_PX) return 1;
  return 0;
}

/**
 * Where a scroll step moves the selection's moving end: to the top-left visible cell when
 * scrolling up, the bottom-right one when scrolling down, only if that extends the
 * selection; null leaves it where it is.
 */
export function extendedEnd(
  end: ScreenCell,
  direction: ScrollDirection,
  view: { top: number; bottom: number; lastCol: number },
): ScreenCell | null {
  if (direction < 0) return view.top < end.row ? { col: 0, row: view.top } : null;
  return view.bottom > end.row ? { col: view.lastCol, row: view.bottom } : null;
}

/**
 * Runs `step` every AUTO_SCROLL_INTERVAL_MS in one direction until told otherwise. Set to
 * the direction it already scrolls in it keeps the running interval; another restarts it.
 */
export class AutoScroll {
  private timer: unknown;
  private direction: ScrollDirection | 0 = 0;

  constructor(
    private readonly step: (direction: ScrollDirection) => void,
    private readonly timers: AutoScrollTimers = globalThis,
  ) {}

  /** Scrolls in `direction` from now on, or stops for 0. */
  scroll(direction: ScrollDirection | 0): void {
    if (direction === this.direction) return;
    if (this.direction !== 0) this.timers.clearInterval(this.timer);
    this.direction = direction;
    if (direction === 0) return;
    this.timer = this.timers.setInterval(() => this.step(direction), AUTO_SCROLL_INTERVAL_MS);
  }
}
