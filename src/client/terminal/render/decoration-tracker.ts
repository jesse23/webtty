// webtty (ADR 043, ADR 055, ADR 061), not from upstream.
// The decoration tracker (object): what a frame draws over the cells' own colours (the
// selection, the search matches, the hovered link), compared with what the last frame drew,
// so a frame repaints only the rows whose decorations changed.

import type { HighlightSpan, SearchHighlights } from './search-highlights';
import { highlightRows, spansKey } from './search-highlights';
import { type CellRange, moveRangeRows, sameRange } from '../cell-range';
import type { FrameDecorations } from './renderable';
import { changeRow } from './row-band';

/** The selection as the renderer reads it, in viewport rows, not clamped to the viewport. */
export interface SelectionSource {
  hasSelection(): boolean;
  getSelectionRange(): CellRange | null;
}

/**
 * Holds the decorations to draw and marks the rows they changed in. They are anchored to
 * buffer lines like the canvas rows, so they follow a copied scroll.
 */
export class DecorationTracker {
  /** Where the selection is read from each frame. */
  selection?: SelectionSource;
  /** The search matches to highlight (ADR 055), or null for none. */
  search: SearchHighlights | null = null;
  /**
   * The hovered link's range (OSC 8 or regex), in viewport rows, or null for none. The
   * engine's hyperlink_id is a 1-bit "has a link" flag, not an id, so the range is the
   * only thing that tells one link from another. (webtty)
   */
  link: CellRange | null = null;
  /** This frame's decorations, in canvas rows, as the cell painter reads them. */
  readonly frame: FrameDecorations = { selection: null, searchSpans: [], link: null };
  // The `spansKey` of each canvas row with search spans, and the canvas row of screen row 0,
  // both of the last frame
  private searchKeys: string[] = [];
  private lastOrigin = 0;

  /**
   * Sets this frame's decorations, screen row 0 being canvas row `origin` and `view` the
   * viewport's whole line, and marks in `state` the rows whose selection, search spans or
   * link underline changed. A row that is invalid stays so until it is drawn with the
   * decorations of that frame.
   */
  mark(
    state: Uint8Array,
    origin: number,
    view: number,
    cols: number,
    scrollbackLength: number
  ): void {
    const { frame } = this;
    const top = origin - view;
    // The rows the canvas content moved down by since the last frame (a copied scroll)
    const moved = origin - this.lastOrigin;
    this.lastOrigin = origin;

    const selection = this.selection?.hasSelection() ? this.selection.getSelectionRange() : null;
    const lastSelection = moveRangeRows(frame.selection, moved);
    frame.selection = moveRangeRows(selection, top);
    markRange(state, lastSelection, frame.selection);

    // A link underline is drawn at viewport rows, which are other canvas rows after a
    // scroll: clear it where it was drawn and draw it where it is.
    const lastLink = moveRangeRows(frame.link, moved);
    frame.link = moveRangeRows(this.link, top);
    markRange(state, lastLink, frame.link);

    frame.searchSpans = this.searchSpans(scrollbackLength - origin, state.length, cols);
    const keys = frame.searchSpans.map(spansKey);
    for (let k = 0; k < state.length; k++) {
      if (keys[k] !== this.searchKeys[k - moved]) changeRow(state, k);
    }
    this.searchKeys = keys;
  }

  /** The search spans of `total` canvas rows, the first showing engine row `first`. (ADR 055) */
  private searchSpans(
    first: number,
    total: number,
    cols: number
  ): (HighlightSpan[] | undefined)[] {
    const spans = new Array<HighlightSpan[] | undefined>(total);
    if (!this.search) return spans;
    for (const [row, s] of highlightRows(this.search, first, first + total - 1, cols)) {
      spans[row - first] = s;
    }
    return spans;
  }
}

/** Marks the rows of two different ranges changed, clamped to the canvas rows. */
function markRange(state: Uint8Array, last: CellRange | null, next: CellRange | null): void {
  if (sameRange(last, next)) return;
  for (const range of [last, next]) {
    if (!range) continue;
    const end = Math.min(range.endRow, state.length);
    for (let k = Math.max(0, range.startRow); k <= end; k++) changeRow(state, k);
  }
}
