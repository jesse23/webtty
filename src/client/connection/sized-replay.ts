// Parses the session replay at the sizes it was written at (object, ADR 077). The output
// moves the cursor to absolute rows, and ConPTY repaints its whole screen on a resize:
// parsed at another size, those rows are other lines, which are then overwritten.

/** How the message the server sends ahead of the replay starts (`replayHeader`). */
const HEADER = '{"type":"replay"';

/** What changes the size the output is parsed at. */
export interface ReplayGrid {
  /** Resizes the engine alone: the PTY is not told and nothing is painted. */
  resize(cols: number, rows: number): void;
  /**
   * Puts the engine back at the terminal's own size, or behind ConPTY leaves it at the last
   * part's until ConPTY has the terminal's.
   */
  restore(cols: number, rows: number): void;
  /** Runs `writes`, all parts and the sizes between them, as one write to the terminal. */
  keepView(writes: () => void): void;
  /**
   * Writes a part that follows a resize, behind ConPTY: it starts with what ConPTY still
   * printed at the size before. Without it the part is written at its size from the start.
   */
  follow?(part: string, cols: number, rows: number, feed: (data: string) => void): void;
}

/**
 * Holds the replay back until all of it is here, then writes it part by part, so that no
 * frame shows it at another size. The server says with its first message how long the parts
 * are; a server that does not is followed as before.
 */
export class SizedReplay {
  private first = false;
  private parts: [chars: number, cols: number, rows: number][] = [];
  private held = '';
  private missing = 0;
  /** Whether what {@link write} is feeding is the replay, not live output. */
  replaying = false;

  constructor(private readonly grid: ReplayGrid) {}

  /** A connection opened: its first message may be the header. */
  connected(): void {
    this.first = true;
    this.parts = [];
    this.held = '';
    this.missing = 0;
  }

  /** Takes a message in; true if there is nothing to parse yet, else {@link write} it. */
  holds(data: string): boolean {
    if (this.first) {
      this.first = false;
      if (data.startsWith(HEADER)) {
        this.parts = JSON.parse(data).parts;
        this.missing = this.parts.reduce((sum, [chars]) => sum + chars, 0);
        return true;
      }
    }
    if (this.missing <= 0) return false;
    this.missing -= data.length;
    this.held += data;
    return this.missing > 0;
  }

  /** Writes the message {@link holds} let through, after the replay it completes. */
  write(data: string, feed: (data: string) => void): void {
    if (!this.held) {
      feed(data);
      return;
    }
    const { held, parts } = this;
    this.held = '';
    let at = 0;
    const [, lastCols, lastRows] = parts[parts.length - 1];
    this.grid.keepView(() => {
      this.replaying = true;
      try {
        for (const [chars, cols, rows] of parts) {
          const part = held.slice(at, at + chars);
          if (at > 0 && this.grid.follow) {
            this.grid.follow(part, cols, rows, feed);
          } else {
            this.grid.resize(cols, rows);
            feed(part);
          }
          at += chars;
        }
      } finally {
        this.replaying = false;
        this.grid.restore(lastCols, lastRows);
      }
    });
    // Live output that came in the same message
    if (at < held.length) feed(held.slice(at));
  }
}
