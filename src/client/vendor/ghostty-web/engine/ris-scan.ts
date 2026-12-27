// webtty (ADR 073, ADR 061), not from upstream.
// The RIS scanner (object): finds where a full reset (ESC c) ends in output, also when it
// is split across writes, so the engine can put the dynamic colours back at that point.

const ESC = 0x1b;
const LOWER_C = 0x63;

/** OSC 110, 111 and 112: the configured foreground, background and cursor colour. */
export const RESET_COLORS = new TextEncoder().encode('\x1b]110\x07\x1b]111\x07\x1b]112\x07');

/** Whether a byte after ESC leaves the sequence open: C0 but CAN, SUB and ESC, and DEL. */
function isIgnored(byte: number): boolean {
  return byte === 0x7f || (byte < 0x20 && byte !== 0x18 && byte !== 0x1a && byte !== ESC);
}

/**
 * Finds each RIS in output fed to the terminal. An ESC starts a new sequence from any parser
 * state, inside a string too, so ESC followed by `c` is always a RIS, also with control
 * characters between the two, which the parser runs without leaving the sequence.
 */
export class RisScan {
  /** Whether the output fed so far ends in an open ESC. */
  private escaped = false;

  /**
   * The index just past the first RIS that ends in `bytes` after `from`, or -1. At index 0
   * the ESC may be in the output before.
   */
  next(bytes: Uint8Array, from = 0): number {
    if (from === 0 && this.escaped) {
      const end = risEnd(bytes, 0);
      if (end !== -1) return end;
    }
    for (let esc = bytes.indexOf(ESC, from); esc !== -1; esc = bytes.indexOf(ESC, esc + 1)) {
      const end = risEnd(bytes, esc + 1);
      if (end !== -1) return end;
    }
    return -1;
  }

  /** Notes that `bytes` was fed, so a RIS split after it is found in the next write. */
  fed(bytes: Uint8Array): void {
    let last = bytes.length - 1;
    while (last >= 0 && isIgnored(bytes[last])) last--;
    if (last >= 0) this.escaped = bytes[last] === ESC;
  }
}

/** The index past the `c` that ends a RIS whose ESC is just before `from`, or -1. */
function risEnd(bytes: Uint8Array, from: number): number {
  let at = from;
  while (at < bytes.length && isIgnored(bytes[at])) at++;
  return bytes[at] === LOWER_C ? at + 1 : -1;
}
