// webtty (ADR 079), not from upstream.
// The Blood engine's search (object): over the scrollback and the screen in one go, which
// takes a millisecond or two for 10,000 lines, and again when the content has changed.

import type { ScreenRange, SearchState } from '../engine/engine-types';
import type { BloodContext } from './blood-context';
import type { BloodScreen } from './blood-screen';

/** One search at a time, its matches newest first. */
export class BloodSearch {
  private needle = '';
  private matches: Int32Array = new Int32Array(0);
  private selected: number | null = null;
  /** The generation the last search was made at. */
  private passGen = 0;
  /** The rows evicted when the matches were read: they moved up by as many as have gone since. */
  private evicted = 0;

  constructor(
    private readonly ctx: BloodContext,
    private readonly screen: BloodScreen,
  ) {}

  setSearch(needle: string): void {
    if (needle === this.needle) return;
    this.needle = needle;
    this.selected = null;
    this.passGen = 0;
    this.matches = new Int32Array(0);
  }

  /** Searches if the content has changed since the last time; true if it did. */
  searchStep(): boolean {
    const { ctx } = this;
    if (!this.needle || this.passGen === ctx.generation) return false;
    this.passGen = ctx.generation;
    ctx.callWith('vtw_search', new TextEncoder().encode(this.needle));
    this.readMatches();
    return true;
  }

  searchSelect(direction: 'next' | 'previous'): boolean {
    const total = this.matches.length / 4;
    if (total === 0) return false;
    const at = this.selected;
    if (direction === 'next') this.selected = at === null ? 0 : (at + 1) % total;
    else this.selected = ((at ?? 0) - 1 + total) % total;
    return true;
  }

  searchState(): SearchState {
    return { total: this.matches.length / 4, selected: this.selected };
  }

  searchSelectedMatch(): ScreenRange | null {
    if (this.selected === null) return null;
    const [startCol, startRow, endCol, endRow] = this.matches.subarray(this.selected * 4);
    return { start: { col: startCol, row: startRow }, end: { col: endCol, row: endRow } };
  }

  searchMatches(): Int32Array {
    return this.matches;
  }

  /** Takes the matches of a search, with the selected one still selected if it is there. */
  private readMatches(): void {
    const { ctx, screen } = this;
    const was = this.searchSelectedMatch()?.start;
    const gone = screen.evicted - this.evicted;
    this.evicted = screen.evicted;
    this.matches = new Int32Array(ctx.takeWords(ctx.call('vtw_search_hits')).buffer);
    if (!was) return;
    const total = this.matches.length / 4;
    const row = was.row - gone;
    for (let i = 0; i < total; i++) {
      if (this.matches[i * 4 + 1] !== row || this.matches[i * 4] !== was.col) continue;
      this.selected = i;
      return;
    }
    this.selected = total === 0 ? null : Math.min(this.selected ?? 0, total - 1);
  }
}
