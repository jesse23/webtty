// webtty (ADR 055, ADR 061), not from upstream.
// Find in the scrollback (controller): the needle on the engine's search, stepped a few
// milliseconds a frame by the render loop, its matches handed to the renderer, and the
// view taken to and kept on the selected match (ADR 055). Moved out of terminal.ts (ADR 061).

import type { ScreenRange, SearchState } from '../engine/engine-types';
import { browserClock, type Clock } from '../lifecycle/clock';
import type { TerminalContext } from './terminal-context';

/** The time the search may take in a frame, in milliseconds. */
const FIND_STEP_MS = 4;

/**
 * While output keeps changing the matches, they are read again at most every this many
 * times the last read took.
 */
export const FIND_READ_BACKOFF = 10;

/**
 * The `viewportY` that shows `match` as Ghostty's search does: none (null) when any of
 * its rows is in view, otherwise the one with its first row at the top, clamped to the
 * scrollback.
 */
export function viewportYToShow(
  match: ScreenRange,
  scrollback: number,
  viewportY: number,
  rows: number,
): number | null {
  const top = scrollback - Math.floor(viewportY);
  if (match.end.row >= top && match.start.row < top + rows) return null;
  return Math.max(0, Math.min(scrollback, scrollback - match.start.row));
}

/** Where the selected match was when the view last followed it. */
interface FindAnchor {
  row: number;
  scrollback: number;
}

/**
 * The `viewportY` that keeps a scrolled view on its rows after output: it moves by the
 * lines that scrolled into the scrollback, what it grew by plus what was pruned from its
 * top (the rows the anchor's row moved up by).
 */
export function keptViewportY(
  viewportY: number,
  anchor: FindAnchor,
  row: number,
  scrollback: number,
): number {
  return Math.max(
    0,
    Math.min(scrollback, viewportY + (scrollback - anchor.scrollback) + (anchor.row - row)),
  );
}

/**
 * Ghostty's `search`, `navigate_search` and `end_search` on one terminal. The search runs
 * in `step`, which the render loop calls before each render.
 */
export class FindController {
  // The needle, '' with no search open
  private needle = '';
  // Whether the matches need reading again, and when they may be
  private stale = false;
  private readAt = 0;
  // Where the selected match was when the view last followed it
  private anchor: FindAnchor | null = null;
  // The count last reported
  private state: SearchState = { total: 0, selected: null };

  /**
   * `changed` hears of a new count or selected match (onFindChange); `clock` times a read
   * of the matches, for its backoff.
   */
  constructor(
    private readonly terminal: TerminalContext,
    private readonly changed: (state: SearchState) => void,
    private readonly clock: Pick<Clock, 'now'> = browserClock,
  ) {}

  /**
   * Whether the view follows a selected match: output then keeps the view on its rows
   * instead of scrolling to the bottom.
   */
  get anchored(): boolean {
    return this.anchor !== null;
  }

  /** Starts a search for `needle`, every match highlighted and none selected; '' ends it. */
  find(needle: string): void {
    this.needle = needle;
    this.terminal.engine.setSearch(needle);
    this.anchor = null;
    this.stale = !!needle;
    this.readAt = 0;
    this.terminal.renderer.setSearchHighlights(null);
    this.report();
  }

  /** Sets the needle again on the new engine Terminal.reset() made. */
  restart(): void {
    if (this.needle) this.find(this.needle);
  }

  /**
   * Selects the next match (toward older output) or the previous one, and scrolls to it
   * if none of its rows is in view. False with no search open.
   */
  select(direction: 'next' | 'previous'): boolean {
    if (!this.needle) return false;
    const { engine } = this.terminal;
    engine.searchSelect(direction);
    const match = engine.searchSelectedMatch();
    if (match) {
      const y = viewportYToShow(
        match,
        engine.getScrollbackLength(),
        this.terminal.viewportY,
        this.terminal.rows,
      );
      if (y !== null) this.terminal.scrollToLine(y);
    }
    this.anchor = match && { row: match.start.row, scrollback: engine.getScrollbackLength() };
    this.stale = true;
    this.readAt = 0;
    this.report();
    return true;
  }

  /**
   * Runs the search for a few milliseconds and, when its results changed, gives the
   * renderer the matches. Reading them takes a few milliseconds with tens of thousands,
   * so while output keeps changing them they are read at most every ten times the last
   * read took. A scrolled view on a selected match is kept on its rows.
   */
  step(now: number): void {
    if (!this.needle) return;
    const { engine } = this.terminal;
    if (engine.searchStep(FIND_STEP_MS)) {
      this.stale = true;
      this.report();
    }
    if (!this.stale || now < this.readAt) return;
    const started = this.clock.now();
    const selected = engine.searchSelectedMatch();
    this.terminal.renderer.setSearchHighlights({ matches: engine.searchMatches(), selected });
    this.stale = false;
    this.readAt = now + (this.clock.now() - started) * FIND_READ_BACKOFF;
    const scrollback = engine.getScrollbackLength();
    const viewportY = this.terminal.viewportY;
    if (selected && this.anchor && viewportY > 0) {
      this.terminal.scrollToLine(
        keptViewportY(viewportY, this.anchor, selected.start.row, scrollback),
      );
    }
    this.anchor = selected && { row: selected.start.row, scrollback };
  }

  /** Reports if the count or the selected match changed. */
  private report(): void {
    const state = this.terminal.engine.searchState();
    if (state.total === this.state.total && state.selected === this.state.selected) return;
    this.state = state;
    this.changed(state);
  }
}
