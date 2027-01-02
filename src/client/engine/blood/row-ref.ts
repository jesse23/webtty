// webtty (ADR 042, ADR 061), not from upstream.
// A decoded row (object) and the pure helpers on its cells (util): the shape the render
// state and the scrollback rows are kept in.

import type { EngineCell, EngineRow, PlaceholderCell } from '../cell-types';

/** A decoded row: JS-owned cells and the strings of its multi-codepoint graphemes. */
export class RowRef implements EngineRow {
  readonly cells: EngineCell[];
  /** Column → grapheme string, for cells holding more than one codepoint. */
  graphemes: Map<number, string> | null = null;
  /** The row's kitty placeholder cells, left to right; null for none. (ADR 075) */
  placeholders: PlaceholderCell[] | null = null;

  constructor(cols: number) {
    this.cells = Array.from({ length: cols }, blankCell);
  }

  grapheme(col: number): string {
    return this.graphemes?.get(col) ?? String.fromCodePoint(this.cells[col]?.codepoint || 32);
  }
}

/** A fresh empty cell, the value every decoded cell starts from. */
export function blankCell(): EngineCell {
  return {
    codepoint: 0,
    fg_r: 0,
    fg_g: 0,
    fg_b: 0,
    bg_r: 0,
    bg_g: 0,
    bg_b: 0,
    flags: 0,
    width: 1,
    hyperlink_id: 0,
    grapheme_len: 0,
  };
}

/** Writes 0xRRGGBB foreground and background colours into a cell's channels. */
export function setRgb(cell: EngineCell, fg: number, bg: number): void {
  cell.fg_r = (fg >>> 16) & 0xff;
  cell.fg_g = (fg >>> 8) & 0xff;
  cell.fg_b = fg & 0xff;
  cell.bg_r = (bg >>> 16) & 0xff;
  cell.bg_g = (bg >>> 8) & 0xff;
  cell.bg_b = bg & 0xff;
}
