// webtty (ADR 043, ADR 061), not from upstream.
// The overscan band (object): which lines the canvas rows hold from one frame to the next,
// and which of them have to be painted before they are shown.

import type { IRenderable } from './renderable';
import { changeRow, invalidateRow, nextBand, ROW_INVALID, shiftedRowStates } from './row-band';

/** The canvas rows: `overscan` of them above and below the viewport's. */
export class OverscanBand {
  /**
   * ROW_INVALID, ROW_JOINED or ROW_CUT per canvas row. Rows out of view stay invalid until
   * they come into view.
   */
  state: Uint8Array = new Uint8Array(0);
  // Canvas row k shows viewport row k - overscan at this viewportY, so a scroll within the
  // band only moves the canvas
  private y = 0;

  constructor(private readonly overscan: number) {}

  /** The canvas row of screen row 0. */
  get origin(): number {
    return this.overscan + this.y;
  }

  /** How many canvas rows a viewport of `rows` rows has. */
  rowsFor(rows: number): number {
    return rows + 2 * this.overscan;
  }

  /** Sets how many canvas rows there are; true when that changed, and all have to be painted. */
  setRows(total: number): boolean {
    if (this.state.length === total) return false;
    this.state = new Uint8Array(total);
    return true;
  }

  /**
   * Keeps the canvas rows while the rows in view are among them, else moves the band (see
   * nextBand). Returns by how many rows the canvas content has to move down with it, so that
   * the rows still in view are not painted again. With `all`, or when none of them is still
   * in view, every row is invalid after it and nothing has to move.
   */
  moveTo(view: number, above: number, scrollbackLength: number, all: boolean): number {
    const last = this.y;
    this.y = all ? view : nextBand(last, view, this.overscan, above, scrollbackLength);
    const shift = this.y - last;
    if (all || Math.abs(shift) >= this.state.length) {
      this.state.fill(ROW_INVALID);
      return 0;
    }
    if (shift !== 0) this.state = shiftedRowStates(this.state, shift);
    return shift;
  }

  /**
   * Invalidates the rows the engine changed. Lines that moved come with a full redraw, so
   * every other row is as it was drawn.
   */
  changeDirtyRows(engine: Pick<IRenderable, 'rows' | 'isRowDirty'>): void {
    const { state, origin } = this;
    for (let y = 0; y < engine.rows; y++) {
      if (engine.isRowDirty(y)) changeRow(state, origin + y);
    }
    // Text over a wide character that wrapped to row 0 also changes the blank cell it left
    // at the end of the row above
    if (engine.isRowDirty(0)) invalidateRow(state, origin - 1);
  }
}
