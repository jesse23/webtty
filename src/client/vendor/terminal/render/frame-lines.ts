// webtty (ADR 042, ADR 061), not from upstream.
// Where a frame's rows come from (util): the engine's row that a canvas row shows, from the
// scrollback or the screen.

import type { IRenderable, RowContent } from './renderable';

/** The buffer of a frame and its size, read once. */
export interface RowSource {
  buffer: IRenderable;
  rows: number;
  scrollbackLength: number;
}

/**
 * The line at viewport row `y` for `viewportY`, with the grapheme lookup of the same row:
 * canvas row y is not screen row y while scrolled. Null above the scrollback and below the
 * screen. (webtty)
 */
export function rowContent(source: RowSource, y: number, viewportY: number): RowContent {
  const row = source.buffer.rowAt(source.scrollbackLength - viewportY + y);
  return row ? { line: row.cells, grapheme: (col) => row.grapheme(col) } : { line: null };
}
