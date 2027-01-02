// The grid that fits the terminal's container and the padding around it (util, pure,
// ADR 033). `fitGrid` is after the fit addon of Coder's ghostty-web (`lib/addons/fit.ts`,
// MIT, see terminal/LICENSE). It keeps nothing free for a scrollbar, so what `computeInsets`
// places is less than one cell and the configured padding.

/** A grid size in cells. */
export interface GridSize {
  cols: number;
  rows: number;
}

const MIN_COLS = 2;
const MIN_ROWS = 1;

/**
 * The whole cells of `cell` CSS pixels that fit in `container` with `padding` px on each
 * side, which its client size includes; undefined before the font is measured or the
 * container laid out. No space is kept for a scrollbar: it is drawn over the canvas.
 */
export function fitGrid(
  { clientWidth, clientHeight }: Pick<Element, 'clientWidth' | 'clientHeight'>,
  cell: { width: number; height: number },
  padding: number,
): GridSize | undefined {
  if (!cell.width || !cell.height || !clientWidth || !clientHeight) return undefined;
  // A fraction of a pixel of padding does not cost a column
  const sides = 2 * Math.max(0, Math.trunc(padding));
  return {
    cols: Math.max(MIN_COLS, Math.floor((clientWidth - sides) / cell.width)),
    rows: Math.max(MIN_ROWS, Math.floor((clientHeight - sides) / cell.height)),
  };
}

/** The padding on each side of the canvas, in CSS pixels. */
export interface Insets {
  left: number;
  right: number;
  top: number;
  bottom: number;
}

/**
 * Padding to apply on each side of the canvas. `hGap` and `vGap` are the total space
 * left over in the container (container size minus canvas size), including the
 * configured `padding` on both sides. The top and left edges are exactly `padding`;
 * the leftover, less than one cell, goes to the right and bottom, like most terminal
 * emulators. So `padding` alone decides the gap at the top and left, and `0` puts the
 * terminal flush against whatever is above and to the left of it.
 */
export function computeInsets(hGap: number, vGap: number, padding: number): Insets {
  const p = Math.max(0, padding);
  return {
    left: p,
    right: Math.max(p, hGap - p),
    top: p,
    bottom: Math.max(p, vGap - p),
  };
}
