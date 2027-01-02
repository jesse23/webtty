// webtty (ADR 017, ADR 040, ADR 045), not from upstream.
// Wheel input for apps that scroll themselves (util): how many scroll ticks a wheel event is
// when the app tracks the mouse, and how many arrow keys on the alternate screen without.
// The terminal's `WheelController` routes events here.

/** Wheel travel not yet sent to an app, and its direction. */
export interface WheelAccumulator {
  accum: number;
  dir: number;
}

/** Adds `amount` of travel in `deltaY`'s direction; returns the whole units, negative for up. */
function accumulate(acc: WheelAccumulator, deltaY: number, amount: number): number {
  const dir = deltaY < 0 ? -1 : 1;
  // A direction change drops the remainder.
  if (dir !== acc.dir) {
    acc.accum = 0;
    acc.dir = dir;
  }
  acc.accum += amount;
  const whole = Math.trunc(acc.accum);
  acc.accum -= whole;
  return whole === 0 ? 0 : whole * dir;
}

/**
 * Scroll ticks a wheel event sends to an app that tracks the mouse: negative
 * scrolls up (button 4, SGR 64), positive down (5, SGR 65). Pixel deltas (trackpads, and
 * mouse wheels in Chromium/Safari on macOS) count by distance, one tick per cell
 * height, 1:1 with the OS, and `speed` does not apply (Ghostty skips its scroll
 * multiplier for precision scrolls too). Line and page deltas count one tick per
 * event times `speed`; below 1 the remainder accumulates. (webtty: upstream sent
 * arrow keys on the alternate screen and one SGR per event elsewhere, so trackpads
 * scrolled far ahead of the fingers.)
 */
export function wheelTicks(
  acc: WheelAccumulator,
  e: Pick<WheelEvent, 'deltaY' | 'deltaMode'>,
  cellHeight: number,
  speed: number,
): number {
  // 0 is WheelEvent.DOM_DELTA_PIXEL.
  return accumulate(acc, e.deltaY, e.deltaMode === 0 ? Math.abs(e.deltaY) / cellHeight : speed);
}

/**
 * Arrow keys a wheel event sends on the alternate screen when the app does not
 * track the mouse: one per line of travel, like scrolling the normal screen's
 * scrollback. Pixel deltas count by cell height, line deltas by line, page deltas
 * by `rows`; the remainder accumulates. Negative is up. (webtty: upstream sent
 * round(deltaY / 33) per event, at most 5, so slow trackpad deltas and Firefox's
 * 3-line notches sent nothing.)
 */
export function wheelArrows(
  acc: WheelAccumulator,
  e: Pick<WheelEvent, 'deltaY' | 'deltaMode'>,
  cellHeight: number,
  rows: number,
): number {
  const amount = Math.abs(e.deltaY);
  // 0 is WheelEvent.DOM_DELTA_PIXEL, 1 DOM_DELTA_LINE.
  const lines =
    e.deltaMode === 0 ? amount / cellHeight : e.deltaMode === 1 ? amount : amount * rows;
  return accumulate(acc, e.deltaY, lines);
}

/**
 * One up (`dir` < 0) or down arrow key. With application cursor keys (DECCKM),
 * which less sets, it is ESC O A/B; less ignores ESC [ A/B then.
 */
export function wheelArrowKey(dir: number, applicationCursor: boolean): string {
  return (applicationCursor ? '\x1bO' : '\x1b[') + (dir < 0 ? 'A' : 'B');
}
