// Derived from coder/ghostty-web lib/selection-manager.ts (MIT, see LICENSE and PROVENANCE.md in terminal/).
// Selection coordinates (util): the range between the two ends in viewport rows, and the
// drag and canvas-edge maths of the selection gestures (ADR 043, ADR 061). Pixels to cells
// and viewport rows to screen rows are in core/terminal-geometry.ts.

import type { ScreenCell } from '../../engine/engine-types';
import type { CellRange } from '../render/cell-range';

/** A canvas's client rectangle, as `getBoundingClientRect` reports it. */
export type ClientRect = Pick<DOMRect, 'left' | 'top' | 'right' | 'bottom'>;

/**
 * The range between two selection ends, start first, with its rows counted from the screen
 * row `top`: a selection dragged backwards reads the same as forwards. Rows are not clamped
 * to the viewport.
 */
export function rangeBetween(a: ScreenCell, b: ScreenCell, top: number): CellRange {
  const backwards = a.row > b.row || (a.row === b.row && a.col > b.col);
  const [start, end] = backwards ? [b, a] : [a, b];
  return {
    startCol: start.col,
    startRow: start.row - top,
    endCol: end.col,
    endRow: end.row - top,
  };
}

/**
 * Whether a press has moved far enough to be a drag: half a cell width, so the threshold
 * scales with the font and a plain click never flashes a selection.
 */
export function pastDragThreshold(dx: number, dy: number, cellWidth: number): boolean {
  const threshold = cellWidth * 0.5;
  return dx * dx + dy * dy >= threshold * threshold;
}

/** Whether a client position is outside the rectangle (its edges count as inside). */
export function outsideRect(rect: ClientRect, clientX: number, clientY: number): boolean {
  return (
    clientX < rect.left || clientX > rect.right || clientY < rect.top || clientY > rect.bottom
  );
}

/** Which way a pointer is past the rectangle vertically: -1 above, 1 below, 0 level with it. */
export function verticalOverflow(rect: ClientRect, clientY: number): -1 | 0 | 1 {
  if (clientY < rect.top) return -1;
  if (clientY > rect.bottom) return 1;
  return 0;
}
