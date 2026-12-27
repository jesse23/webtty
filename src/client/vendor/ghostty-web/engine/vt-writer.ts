// webtty (ADR 042, ADR 061, ADR 073), not from upstream.
// The VT writer (binding): puts output into the libghostty-vt terminal, and puts the dynamic
// colours back at each RIS, which libghostty-vt's own RIS keeps.
import type { EngineContext } from './engine-context';
import { RESET_COLORS, RisScan } from './ris-scan';

/** Writes output to the terminal of one `EngineContext`. */
export class VtWriter {
  private readonly ris = new RisScan();

  constructor(private readonly ctx: EngineContext) {}

  /**
   * Writes output: the bytes consumed, null if `untilGround` did not reach ground. The
   * colours are reset right after a RIS, before the output after it.
   */
  write(bytes: Uint8Array, untilGround: boolean): number | null {
    let from = 0;
    let end = this.ris.next(bytes);
    if (!untilGround) {
      for (; end !== -1; end = this.ris.next(bytes, from)) {
        this.vtWrite(bytes.subarray(from, end), false);
        this.vtWrite(RESET_COLORS, false);
        from = end;
      }
    }
    const rest = this.vtWrite(from ? bytes.subarray(from) : bytes, untilGround);
    // A RIS ends at ground, where an until-ground write stops
    if (untilGround && rest !== null && rest === end) this.vtWrite(RESET_COLORS, false);
    const consumed = rest === null ? null : from + rest;
    this.ris.fed(bytes.subarray(0, consumed ?? bytes.length));
    return consumed;
  }

  /** vt_write, or vt_write_until ground: the bytes consumed, null if ground was not reached. */
  private vtWrite(bytes: Uint8Array, untilGround: boolean): number | null {
    // The view's offset is kept: a write leaves Ghostty's viewport at the bottom (a pin is
    // released after it, ADR 066), and the renderer repaints what the write changed.
    const { ex, at, L } = this.ctx;
    let consumed: number | null = bytes.length;
    // write_until takes NULL for no bytes, and then only says whether it is at ground
    const ptr = bytes.length > 0 ? ex.ghostty_wasm_alloc(bytes.length) : 0;
    if (bytes.length > 0 && !ptr) throw new Error('libghostty-vt: out of memory');
    if (ptr) this.ctx.u8().set(bytes, ptr);
    if (untilGround) {
      const W = L.writeStop;
      this.ctx.dv().setUint32(at.writeStop + W.sizeField, W.size, true);
      const rc = ex.ghostty_terminal_vt_write_until(
        this.ctx.term,
        ptr,
        bytes.length,
        W.GROUND,
        at.writeStop
      );
      consumed =
        rc === L.result.SUCCESS ? this.ctx.dv().getUint32(at.writeStop + W.consumed, true) : null;
    } else if (ptr) {
      ex.ghostty_terminal_vt_write(this.ctx.term, ptr, bytes.length);
    }
    if (ptr) ex.ghostty_wasm_free(ptr, bytes.length);
    return consumed;
  }
}
