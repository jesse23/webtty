// webtty (ADR 079), not from upstream.
// The Blood engine's search (object): passes over the scrollback and the screen a few
// milliseconds at a time. A pass goes on while output comes in; when it is done and the
// content has changed, the next step starts another.

import type { ScreenRange, SearchState } from '../engine/engine-types';
import type { BloodContext } from './blood-context';
import type { BloodScreen } from './blood-screen';

/** Rows searched between two looks at the clock. */
const STEP_ROWS = 512;

/** One search at a time, its matches newest first. */
export class BloodSearch {
  private needle = '';
  private matches: Int32Array = new Int32Array(0);
  private selected: number | null = null;
  /** The generation the last pass started at, and whether it is still going. */
  private passGen = 0;
  private passAlternate = false;
  private passing = false;
  /** The rows evicted when the matches were read: they moved up by as many as have gone since. */
  private evicted = 0;

  constructor(
    private readonly ctx: BloodContext,
    private readonly screen: BloodScreen,
    private readonly now: () => number = () => performance.now(),
  ) {}

  setSearch(needle: string): void {
    if (needle === this.needle) return;
    this.needle = needle;
    this.selected = null;
    this.passGen = 0;
    this.passing = false;
    this.matches = new Int32Array(0);
  }

  /** Searches for at most about `budgetMs`; true if it did work. */
  searchStep(budgetMs: number): boolean {
    const { ctx, screen } = this;
    if (!this.needle) return false;
    if (!this.passing && this.passGen === ctx.generation) return false;
    if (!this.passing || this.passAlternate !== screen.alternate) {
      this.passGen = ctx.generation;
      this.passAlternate = screen.alternate;
      this.passing = true;
      ctx.callWith('vtw_search_start', new TextEncoder().encode(this.needle));
    }
    const end = this.now() + budgetMs;
    do {
      if (ctx.call('vtw_search_step', STEP_ROWS) === 1) continue;
      this.passing = false;
      this.readMatches();
      break;
    } while (this.now() < end);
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

  /** Takes the matches of a finished pass, with the selected one still selected if it is there. */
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
