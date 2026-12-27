// webtty (ADR 073, ADR 061), not from upstream.
// The RIS scanner (object): finds where a full reset (ESC c) ends in output, also when it
// is split across writes, so the engine can put the dynamic colours back at that point.

const ESC = 0x1b;
const LOWER_C = 0x63;

/** OSC 110, 111 and 112: the configured foreground, background and cursor colour. */
export const RESET_COLORS = new TextEncoder().encode('\x1b]110\x07\x1b]111\x07\x1b]112\x07');

/**
 * Finds each RIS in output fed to the terminal. An ESC starts a new sequence from any parser
 * state, inside a string too, so ESC followed by `c` is always a RIS.
 */
export class RisScan {
  /** Whether the output fed so far ends in an ESC. */
  private escaped = false;

  /**
   * The index just past the first RIS that ends in `bytes` after `from`, or -1. At index 0
   * the ESC may be the last byte of the output before.
   */
  next(bytes: Uint8Array, from = 0): number {
    if (from === 0 && this.escaped && bytes[0] === LOWER_C) return 1;
    for (let esc = bytes.indexOf(ESC, from); esc !== -1; esc = bytes.indexOf(ESC, esc + 1)) {
      if (bytes[esc + 1] === LOWER_C) return esc + 2;
    }
    return -1;
  }

  /** Notes that `bytes` was fed, so a RIS split after it is found in the next write. */
  fed(bytes: Uint8Array): void {
    if (bytes.length > 0) this.escaped = bytes[bytes.length - 1] === ESC;
  }
}
