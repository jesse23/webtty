// Derived from coder/ghostty-web lib/terminal.ts (MIT, see LICENSE and PROVENANCE.md in terminal/).
// The cell the pointer is on, and the row of the scrollback that is (util): one mapping for
// the links and the selection (ADR 061).

/**
 * The viewport cell under a client position: the column from the canvas's left edge, the
 * row from where viewport row 0 starts, the scroll offset below the canvas top (ADR 043).
 * The row can be outside the grid when the pointer is in the padding.
 */
export function pointerCell(
  clientX: number,
  clientY: number,
  canvasRect: { left: number; top: number },
  cell: { width: number; height: number },
  scrollOffset: number,
): { x: number; y: number } {
  return {
    x: Math.floor((clientX - canvasRect.left) / cell.width),
    y: Math.floor((clientY - canvasRect.top - scrollOffset) / cell.height),
  };
}

/**
 * The absolute buffer row (0 = the oldest scrollback row) shown on `viewportRow`, with the
 * view `viewportY` lines back from the bottom. The view is floored to whole lines, as the
 * renderer and the selection floor it, so a smooth-scroll offset never moves a row.
 */
export function viewportRowToBufferRow(
  viewportRow: number,
  scrollbackLength: number,
  viewportY: number,
): number {
  return scrollbackLength - Math.max(0, Math.floor(viewportY)) + viewportRow;
}
