// Resizes the terminal where ConPTY resized in the output (object, ADR 077). ConPTY gets the
// new size a moment after the browser knows it and still prints at the old size until then.
// A terminal that resized first keeps those lines on its screen, where ConPTY's repaint of
// its own screen covers them. So the size goes to ConPTY first, and the terminal follows
// where that repaint starts. Nothing needs to be added to the output.

import type { Terminal } from '../vendor/ghostty-web';
import type { FitterHost, GridProposal } from './fitter';

const HOME = '\x1b[H';
const HIDE_CURSOR = '\x1b[?25l';
const HIDE = '\x1b\\[\\?25l';
const SIZE = '(?:\x1b\\[8;\\d+;\\d+t)?';
const COLOR = '\x1b\\[[\\d;]*m';
const COLORS = `(?:${COLOR}){0,9}`;
/**
 * The start of ConPTY's repaint, which follows every resize: it hides the cursor, states
 * its size (the first time only), sets the colours, goes to the last row and scrolls the
 * lines it still has to, then goes home and draws every row. The scrolling is meant for
 * the new size. A cursor that is hidden already is not hidden again.
 */
const REPAINT = new RegExp(
  `(?:${HIDE})?${SIZE}${COLORS}(?:\x1b\\[\\d+;1H\\n+${COLORS})?\x1b\\[H` +
    `|${HIDE}${SIZE}${COLORS}[\\r\\n]+${COLORS}\x1b\\[H`,
);
/** The first row of the repaint, up to its line end or a control sequence but for colours. */
const FIRST_ROW = new RegExp(`\x1b\\[H((?:${COLOR}|[^\x00-\x1f])*)`);
const ALL_COLORS = new RegExp(COLOR, 'g');

/** How long the terminal waits for the repaint before it resizes anyway, in ms. */
export const REPAINT_WAIT_MS = 1000;

/** After this many waits in a row without a repaint, this ConPTY is taken to send none. */
export const MAX_MISSED = 3;

/** The connection as the resize uses it: PtyConnection. */
export interface ResizeLink {
  isOpen(): boolean;
  sendResize(cols: number, rows: number): void;
}

/** The timers the wait runs on, the window's in production. */
export interface ResizeTimers {
  setTimeout(handler: () => void, ms: number): number;
  clearTimeout(id: number): void;
}

/** The fitter's terminal behind ConPTY: one resize at a time is with ConPTY, the last one asked for is next. */
export class ConptyResize implements FitterHost {
  /** The size ConPTY was sent, until the terminal has it too. */
  private sent: GridProposal | null = null;
  /** The size asked for since, to send next. */
  private next: GridProposal | null = null;
  private timer = 0;
  /** The first fit, right after the page loads, has no lines to lose and is not held up. */
  private started = false;
  /** Waits in a row that ended without a repaint. */
  private missed = 0;
  /** Whether the terminal is getting the size ConPTY already has, which is not sent again. */
  applying = false;

  constructor(
    private readonly term: Pick<Terminal, keyof FitterHost | 'wasmTerm'>,
    private readonly link: ResizeLink,
    private readonly timers: ResizeTimers,
  ) {}

  /** The size the terminal has or is about to have, so a fit does not ask for it again. */
  get cols(): number {
    return (this.next ?? this.sent ?? this.term).cols;
  }

  get rows(): number {
    return (this.next ?? this.sent ?? this.term).rows;
  }

  syncCellPixelSize(): void {
    this.term.syncCellPixelSize();
  }

  /**
   * Sends ConPTY the size, now or after the one it is working on. The terminal is resized at
   * once without a connection, or when ConPTY has stopped sending repaints to wait for.
   */
  resize(cols: number, rows: number): void {
    if (this.sent) {
      this.next = { cols, rows };
      return;
    }
    if (!this.started || !this.link.isOpen() || this.missed >= MAX_MISSED) {
      this.started = true;
      this.term.resize(cols, rows);
      return;
    }
    this.sent = { cols, rows };
    this.timer = this.timers.setTimeout(() => {
      this.missed++;
      this.apply();
    }, REPAINT_WAIT_MS);
    this.link.sendResize(cols, rows);
  }

  /**
   * Passes output to `write`, resizing the terminal in between where the repaint starts.
   * With the cursor in the top row the repaint has no usual start, see {@link follow}: it is
   * then any output that hides the cursor or goes home, or any at all if it is hidden.
   */
  output(data: string, write: (data: string) => void): void {
    const { sent } = this;
    if (!sent) {
      // A repaint that came after its wait: this ConPTY does send them
      if (this.missed > 0 && REPAINT.test(data)) this.missed = 0;
      write(data);
      return;
    }
    const cursor = this.term.wasmTerm?.getCursor();
    const starts =
      cursor?.y === 0
        ? !cursor.visible || data.includes(HIDE_CURSOR) || data.includes(HOME)
        : REPAINT.test(data);
    if (!starts) {
      write(data);
      return;
    }
    this.missed = 0;
    this.follow(data, sent, () => this.apply(), write);
  }

  /**
   * Writes output that has the repaint for `size` in it, calling `resize` where it starts, or
   * before all of it if the start is not found. With the cursor in the top row ConPTY does
   * not go home first, so the repaint starts where it hides the cursor, or at once if the
   * cursor is hidden already. The replay of earlier output uses this too.
   */
  follow(
    data: string,
    size: GridProposal,
    resize: () => void,
    write: (data: string) => void,
  ): void {
    const cursor = this.term.wasmTerm?.getCursor();
    const top = cursor?.y === 0;
    if (top && !cursor.visible) {
      resize();
      write(data);
      return;
    }
    const at = data.search(REPAINT);
    const hide = top ? data.indexOf(HIDE_CURSOR) : -1;
    if (at < 0 || (top && at !== hide)) {
      if (hide > 0) write(data.slice(0, hide));
      resize();
      write(data.slice(Math.max(hide, 0)));
      return;
    }
    if (at > 0) write(data.slice(0, at));
    resize();
    const home = data.indexOf(HOME, at);
    if (home > at) write(data.slice(at, home));
    const above = this.rowsAbove(data.slice(home), size);
    if (above > 0) write(`\x1b[${size.rows};1H${'\n'.repeat(above)}`);
    write(data.slice(home));
  }

  /** A new connection: it sends the terminal's size when it opens, so that has to be the last one. */
  connected(): void {
    this.missed = 0;
    if (!this.sent) return;
    this.sent = this.next ?? this.sent;
    this.next = null;
    this.apply();
  }

  /** Stops waiting. */
  dispose(): void {
    this.timers.clearTimeout(this.timer);
    this.sent = this.next = null;
  }

  /**
   * How many rows of the terminal are above the first one of the repaint. A line ConPTY had
   * not printed yet when it got smaller is in the repaint only, and moved its top row on by
   * one: the rows above it go to the scrollback, or the repaint covers them.
   */
  private rowsAbove(repaint: string, { cols, rows }: GridProposal): number {
    const first = FIRST_ROW.exec(repaint)?.[1].replace(ALL_COLORS, '').trimEnd();
    const engine = this.term.wasmTerm;
    if (!first || !engine || engine.isAlternateScreen()) return 0;
    for (let y = 0; y < rows; y++) {
      const row = (engine.getLine(y) ?? [])
        .map((cell) => (cell.width ? String.fromCodePoint(cell.codepoint || 32) : ''))
        .join('')
        .trimEnd();
      // A row that is full may go on in the next one: the repaint does not end it
      if (row === first || (row.length >= cols && first.startsWith(row))) return y;
    }
    return 0;
  }

  private apply(): void {
    const { sent, next } = this;
    this.dispose();
    if (!sent) return;
    this.applying = true;
    try {
      this.term.resize(sent.cols, sent.rows);
    } finally {
      this.applying = false;
    }
    if (next && (next.cols !== sent.cols || next.rows !== sent.rows)) {
      this.resize(next.cols, next.rows);
    }
  }
}
