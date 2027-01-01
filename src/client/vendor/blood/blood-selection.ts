// webtty (ADR 079), not from upstream.
// The Blood engine's selection (object): the word, line and command output at a cell by
// Ghostty's rules, and the text between two cells.

import type { ScreenCell, ScreenRange } from '../engine/engine-types';
import { graphemeOf } from '../engine/row-ref';
import type { BloodContext } from './blood-context';
import type { BloodMarks } from './blood-marks';
import type { BloodScreen } from './blood-screen';

/** What ends a word in Ghostty. */
const BOUNDARIES = new Set(' \t\'"│`|:;,()[]{}<>$'.split(''));

/** A line with its soft wraps followed, a text per cell: '' for an empty one. */
interface Line {
  start: number;
  text: string[];
}

/** The place of the last text that is more than space, or -1. */
function lastText(text: string[]): number {
  let i = text.length - 1;
  while (i >= 0 && text[i].trim() === '') i--;
  return i;
}

/** Picks ranges of cells and copies their text. */
export class BloodSelection {
  constructor(
    private readonly ctx: BloodContext,
    private readonly screen: BloodScreen,
    private readonly marks: BloodMarks,
  ) {}

  selectWord(cell: ScreenCell): ScreenRange | null {
    if (!this.onGrid(cell)) return null;
    const { start, text } = this.lineAt(cell.row);
    const at = (cell.row - start) * this.ctx.cols + cell.col;
    if (!text[at]) return null;
    const boundary = BOUNDARIES.has(text[at]);
    const joins = (i: number) => !!text[i] && BOUNDARIES.has(text[i]) === boundary;
    let first = at;
    let last = at;
    while (joins(first - 1)) first--;
    while (joins(last + 1)) last++;
    return this.range(start, first, last);
  }

  selectLine(cell: ScreenCell): ScreenRange | null {
    if (!this.onGrid(cell)) return null;
    const { start, text } = this.lineAt(cell.row);
    const first = text.findIndex((t) => t.trim() !== '');
    if (first < 0) return null;
    return this.range(start, first, lastText(text));
  }

  selectOutput(cell: ScreenCell): ScreenRange | null {
    if (!this.onGrid(cell)) return null;
    const output = this.marks.outputAt(cell);
    if (!output) return null;
    // It ends with its last text, not with the blank cells after it
    for (let row = output.end.row; row >= output.start.row; row--) {
      const col = lastText(this.rowText(row));
      if (col >= 0) return { start: output.start, end: { row, col } };
    }
    return null;
  }

  selectionText(start: ScreenCell, end: ScreenCell): string {
    const lastRow = this.screen.scrollback + this.ctx.rows - 1;
    const row = (cell: ScreenCell) => Math.max(0, Math.min(cell.row, lastRow));
    const col = (cell: ScreenCell) => Math.max(0, Math.min(cell.col, this.ctx.cols - 1));
    const text = this.ctx.takeText(
      this.ctx.call('vtw_select_text', row(start), col(start), row(end), col(end)),
    );
    return text.replace(/\n+$/, '');
  }

  private onGrid({ row, col }: ScreenCell): boolean {
    const rows = this.screen.scrollback + this.ctx.rows;
    return row >= 0 && row < rows && col >= 0 && col < this.ctx.cols;
  }

  private wraps(row: number): boolean {
    return this.ctx.call('vtw_wrapped', row) === 1;
  }

  private lineAt(row: number): Line {
    const lastRow = this.screen.scrollback + this.ctx.rows - 1;
    let start = row;
    let end = row;
    while (start > 0 && this.wraps(start - 1)) start--;
    while (end < lastRow && this.wraps(end)) end++;
    const text: string[] = [];
    for (let r = start; r <= end; r++) text.push(...this.rowText(r));
    return { start, text };
  }

  /** The text of each cell of a row; the second half of a wide character has its text too. */
  private rowText(row: number): string[] {
    const ref = this.screen.rowAt(row);
    const text: string[] = [];
    for (let x = 0; x < this.ctx.cols; x++) {
      const cell = ref.cells[ref.base + x];
      if (cell.width === 0) text.push(text.at(-1) ?? '');
      else text.push(cell.codepoint === 0 ? '' : graphemeOf(ref, x));
    }
    return text;
  }

  private range(startRow: number, first: number, last: number): ScreenRange {
    const { cols } = this.ctx;
    const at = (i: number) => ({ row: startRow + Math.floor(i / cols), col: i % cols });
    return { start: at(first), end: at(last) };
  }
}
