// Derived from coder/ghostty-web lib/terminal.ts (MIT, see LICENSE and PROVENANCE.md in terminal/).
// The view's position in the scrollback (object): `y` lines back from the bottom, moved
// only within the scrollback, each move announced and the scrollbar shown (ADR 061), and
// kept on its text across output with Ghostty's viewport pin (ADR 066).

import type { EngineTerminal } from '../../engine/engine-types';
import type { TerminalContext } from './terminal-context';

/** The engine calls that keep a view on its text across a write (ADR 066). */
export type ViewPinEngine = Pick<EngineTerminal, 'pinViewport' | 'unpinViewport'>;

/** Where the view is: `y` = 0 shows the bottom screen, `y` > 0 is scrolled into history. */
export class Viewport {
  /**
   * Lines scrolled back from the bottom; fractional while smooth scrolling. Set directly,
   * it moves the view without an announcement, as Terminal's `viewportY` always has.
   */
  y = 0;
  /** Rows the pinned row is above the view's top row: 1 while part of it shows, else 0. */
  private pinnedAbove = 0;

  /**
   * `scrolled` announces a move (onScroll); `showScrollbar` follows it where there is
   * scrollback.
   */
  constructor(
    private readonly terminal: Pick<TerminalContext, 'wasmTerm' | 'renderer'>,
    private readonly scrolled: (viewportY: number) => void,
    private readonly showScrollbar: () => void,
  ) {}

  /** Scrolls by `amount` lines: negative is up into history, positive down. */
  scrollLines(amount: number): void {
    const scrollbackLength = this.terminal.wasmTerm.getScrollbackLength();
    this.moveTo(Math.max(0, Math.min(scrollbackLength, this.y - amount)), scrollbackLength);
  }

  /** Scrolls to `line` lines back from the bottom, clamped to the scrollback. */
  scrollToLine(line: number): void {
    const scrollbackLength = this.terminal.wasmTerm.getScrollbackLength();
    this.moveTo(Math.max(0, Math.min(scrollbackLength, line)), scrollbackLength);
  }

  /**
   * Scrolls to the bottom, the current output. Announced even from line 0 while part of the
   * row above shows, so the embedder drops its sub-line offset. (webtty, ADR 066)
   */
  scrollToBottom(): void {
    if (this.y === 0 && !this.partRowShown) return;
    this.y = 0;
    this.scrolled(0);
    if (this.terminal.wasmTerm.getScrollbackLength() > 0) this.showScrollbar();
  }

  /**
   * Before a write: pins Ghostty's viewport on the top row in view, so the write moves it
   * with its text (`scroll-to-bottom = no-output`, Ghostty's default; webtty, ADR 066).
   * While the renderer shows part of the row above the view (a smooth scroll's sub-line
   * offset), that row is pinned: it is in view, and a pin on the active screen would follow
   * the output. Returns false, pinning nothing, for a view at the bottom, which follows the
   * output.
   */
  pin(engine: ViewPinEngine = this.terminal.wasmTerm): boolean {
    const line = Math.floor(this.y);
    const partRow = this.partRowShown;
    if (line === 0 && !partRow) return false;
    const top = this.terminal.wasmTerm.getScrollbackLength() - line;
    this.pinnedAbove = partRow && top > 0 ? 1 : 0;
    engine.pinViewport(top - this.pinnedAbove);
    return true;
  }

  /**
   * After the write: the view goes where Ghostty moved the pinned row, which keeps its text
   * through new lines, rows pruned at the scrollback limit and a cleared scrollback. Not a
   * scroll the user made, so it is not announced and shows no scrollbar. (webtty, ADR 066)
   */
  unpin(engine: ViewPinEngine = this.terminal.wasmTerm): void {
    const row = engine.unpinViewport();
    const scrollback = this.terminal.wasmTerm.getScrollbackLength();
    const fraction = this.y - Math.floor(this.y);
    const y = scrollback - row - this.pinnedAbove + fraction;
    this.y = Math.max(0, Math.min(scrollback, y));
  }

  /**
   * Like {@link pin} for several writes with resizes of the engine between them, which
   * Ghostty's viewport does not stay on its text through. Returns what unpins, or null.
   */
  track(): (() => void) | null {
    const engine = this.terminal.wasmTerm;
    let ref = 0;
    const pin: ViewPinEngine = {
      pinViewport: (row) => {
        ref = engine.trackRow(row);
      },
      // Text that is gone, as after a reset, leaves the view at the bottom
      unpinViewport: () => engine.untrackRow(ref) ?? engine.getScrollbackLength(),
    };
    return this.pin(pin) ? () => this.unpin(pin) : null;
  }

  /**
   * Ghostty's `jump_to_prompt`: moves by `delta` OSC 133 prompts (negative is up), the
   * prompt landing as the top row; nothing without marks or past the last one. (webtty,
   * ADR 057)
   */
  jumpToPrompt(delta: number): void {
    const engine = this.terminal.wasmTerm;
    const scrollback = engine.getScrollbackLength();
    const top = scrollback - Math.floor(this.y);
    const row = engine.promptJumpRow(top, delta);
    if (row !== top) this.scrollToLine(scrollback - row);
  }

  /** Whether part of the row above the view shows: a smooth scroll's sub-line offset. */
  private get partRowShown(): boolean {
    return this.terminal.renderer.requestedOffset > 0;
  }

  private moveTo(y: number, scrollbackLength: number): void {
    if (y === this.y) return;
    this.y = y;
    this.scrolled(y);
    if (scrollbackLength > 0) this.showScrollbar();
  }
}
