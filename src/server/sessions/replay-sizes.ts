// The PTY sizes a session's stored scrollback was written at (object, ADR 077): the output
// moves the cursor to absolute rows, and ConPTY repaints its whole screen on a resize, so a
// joining client has to parse each part of the replay at the size it was written for.

/** Characters written at one size, as `[chars, cols, rows]`. */
export type SizedPart = [chars: number, cols: number, rows: number];

/** Most parts kept. Dragging a window edge adds many, and each costs the client a reflow. */
export const MAX_PARTS = 200;

/** Follows the scrollback's sizes, oldest first; one per session. */
export class ReplaySizes {
  private readonly parts: SizedPart[] = [];
  private total = 0;

  /** The PTY has a new size: what is stored from here on was written at it. */
  resized(cols: number, rows: number): void {
    if (this.parts.at(-1)?.[0] === 0) this.parts.pop();
    if (this.is(cols, rows)) return;
    this.parts.push([0, cols, rows]);
    // The oldest text is then parsed at the next size it had.
    if (this.parts.length > MAX_PARTS) {
      const [first] = this.parts.splice(0, 1);
      this.parts[0][0] += first[0];
    }
  }

  /** Whether this is the size the PTY has now. */
  is(cols: number, rows: number): boolean {
    const last = this.parts.at(-1);
    return last?.[1] === cols && last[2] === rows;
  }

  /** `added` characters were stored, and the scrollback was then cut to its last `length`. */
  stored(added: number, length: number): void {
    const last = this.parts.at(-1);
    if (!last) return;
    last[0] += added;
    this.total += added;
    while (this.total > length) {
      const cut = Math.min(this.parts[0][0], this.total - length);
      this.parts[0][0] -= cut;
      this.total -= cut;
      if (this.parts[0][0] === 0 && this.parts.length > 1) this.parts.shift();
    }
  }

  /**
   * Applies `edit` to each part of `scrollback`, given with the offset it starts at, and
   * returns the text that is left with its sizes.
   */
  map(scrollback: string, edit: (part: string, at: number) => string): SizedReplay {
    let text = '';
    let at = 0;
    const parts = this.parts.map(([chars, cols, rows]): SizedPart => {
      const part = edit(scrollback.slice(at, at + chars), at);
      at += chars;
      text += part;
      return [part.length, cols, rows];
    });
    return { text, parts };
  }
}

/** A replay and the sizes its parts were written at. */
export interface SizedReplay {
  text: string;
  parts: SizedPart[];
}

/**
 * The message sent ahead of the replay to a client that connected with `?sizes=1`; the
 * client reads it in `src/client/connection/sized-replay.ts` (a test pins the two).
 */
export function replayHeader(parts: SizedPart[]): string {
  return JSON.stringify({ type: 'replay', parts });
}
