// The grid that fits the terminal's container (util, pure, ADR 033), after the fit addon of
// Coder's ghostty-web (`lib/addons/fit.ts`, MIT, see vendor/terminal/LICENSE).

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
