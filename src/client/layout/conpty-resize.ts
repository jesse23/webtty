// Resizes the terminal where ConPTY resized in the output (object, ADR 077). ConPTY gets the
// new size a moment after the browser knows it and still prints at the old size until then.
// A terminal that resized first keeps those lines on its screen, where ConPTY's repaint of
// its own screen covers them. So the size goes to ConPTY first, and the terminal follows
// where that repaint starts. Nothing needs to be added to the output.

import type { Terminal } from '../terminal';
import type { GridSize } from './fit-grid';
import type { FitterHost } from './fitter';
import { repaintStart } from './repaint-start';

const HOME = '\x1b[H';
// biome-ignore lint/suspicious/noControlCharactersInRegex: control sequences start with ESC
const SCROLL = /\x1b\[\d+;1H\n+/;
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

/** How many times it waits that long while output still comes in, which would lose lines. */
export const MAX_WAITS = 5;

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
  private sent: GridSize | null = null;
  /** The size asked for since, to send next. */
  private next: GridSize | null = null;
  private timer = 0;
  /** The first fit, right after the page loads, has no lines to lose and is not held up. */
  private started = false;
  /** Whether output came since the timer was set, all of it from before the repaint. */
  private printing = false;
  /** Waits in a row that ended without a repaint. */
  private missed = 0;
  /** Whether the terminal is getting the size ConPTY already has, which is not sent again. */
  applying = false;

  constructor(
    private readonly term: Pick<Terminal, keyof FitterHost | 'engine'>,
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

  get canvas(): HTMLElement {
    return this.term.canvas;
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
    this.wait({ cols, rows });
    this.link.sendResize(cols, rows);
  }

  /**
   * After the replay of a session at `cols` by `rows`, where the server then gives ConPTY
   * the terminal's size: puts the terminal at the session's size until the repaint. Returns
   * false, doing nothing, if there is no repaint to wait for.
   */
  joined(cols: number, rows: number): boolean {
    const { term } = this;
    if (this.sent || this.missed >= MAX_MISSED) return false;
    if (cols === term.cols && rows === term.rows) return false;
    this.wait({ cols: term.cols, rows: term.rows });
    this.resizeTerm(cols, rows);
    return true;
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
    const cursor = this.term.engine.getCursor();
    const starts =
      cursor.y === 0
        ? !cursor.visible || data.includes(HIDE_CURSOR) || data.includes(HOME)
        : REPAINT.test(data);
    if (!starts) {
      this.printing = true;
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
  follow(data: string, size: GridSize, resize: () => void, write: (data: string) => void): void {
    const cursor = this.term.engine.getCursor();
    const top = cursor.y === 0;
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
    const home = data.indexOf(HOME, at);
    if (this.keepAbove(data.slice(home + HOME.length), size, resize, write)) {
      write(data.slice(at, home).replace(SCROLL, '') + data.slice(home));
      return;
    }
    resize();
    if (home > at) write(data.slice(at, home));
    const above = this.rowsAbove(data.slice(home), size);
    if (above > 0) write(`\x1b[${size.rows};1H${'\n'.repeat(above)}`);
    write(data.slice(home));
  }

  /**
   * Resizes with only the text above the repaint left on the screen, and moves that to the
   * scrollback: the repaint has the rest. Does nothing and returns false if the repaint is
   * not found on the screen.
   */
  private keepAbove(
    repaint: string,
    size: GridSize,
    resize: () => void,
    write: (data: string) => void,
  ): boolean {
    const { engine } = this.term;
    if (engine.isAlternateScreen()) return false;
    const top = engine.getScrollbackLength();
    const screen = Array.from({ length: engine.rows }, (_, y) => engine.rowAt(top + y));
    const cells = screen.map((row) => row?.cells ?? null);
    const start = repaintStart(
      cells,
      repaint,
      size.rows,
      (y, col) => screen[y]?.grapheme(col) ?? ' ',
    );
    if (!start) return false;
    // Saves the colours for the repaint, which goes on with them, and erases without any
    write(`\x1b7\x1b[m\x1b[${start.row + 1};${start.col + 1}H\x1b[J`);
    resize();
    const { x, y } = engine.getCursor();
    const above = y + (x > 0 ? 1 : 0);
    write(`${above > 0 ? `\x1b[${size.rows};1H${'\n'.repeat(above)}` : ''}\x1b8`);
    return true;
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
  private rowsAbove(repaint: string, { cols, rows }: GridSize): number {
    const first = FIRST_ROW.exec(repaint)?.[1].replace(ALL_COLORS, '').trimEnd();
    const { engine } = this.term;
    if (!first || engine.isAlternateScreen()) return 0;
    for (let y = 0; y < rows; y++) {
      const row = (engine.rowAt(engine.getScrollbackLength() + y)?.cells ?? [])
        .map((cell) => (cell.width ? String.fromCodePoint(cell.codepoint || 32) : ''))
        .join('')
        .trimEnd();
      // A row that is full may go on in the next one: the repaint does not end it
      if (row === first || (row.length >= cols && first.startsWith(row))) return y;
    }
    return 0;
  }

  /** Waits for the repaint at `size`, longer if ConPTY is behind with a program's output. */
  private wait(size: GridSize, waits = 1): void {
    this.sent = size;
    this.printing = false;
    this.timer = this.timers.setTimeout(() => {
      if (this.printing && waits < MAX_WAITS) {
        this.wait(size, waits + 1);
        return;
      }
      this.missed++;
      this.apply();
    }, REPAINT_WAIT_MS);
  }

  /** Resizes the terminal without telling the PTY. */
  private resizeTerm(cols: number, rows: number): void {
    this.applying = true;
    try {
      this.term.resize(cols, rows);
    } finally {
      this.applying = false;
    }
  }

  private apply(): void {
    const { sent, next } = this;
    this.dispose();
    if (!sent) return;
    this.resizeTerm(sent.cols, sent.rows);
    if (next && (next.cols !== sent.cols || next.rows !== sent.rows)) {
      this.resize(next.cols, next.rows);
    }
  }
}
