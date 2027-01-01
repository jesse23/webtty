// webtty (ADR 042, ADR 046, ADR 049, ADR 061, ADR 073, ADR 077, ADR 078), not from upstream.
// The terminal's configuration (object): the scrollback limits, default modes, cursor
// and colours applied at creation, and the cursor blink that DECSCUSR sets, kept in
// Ghostty's mode 12 bit after every write.

import type { RenderStateCursor } from '../../engine/cell-types';
import { scanCursorBlink } from './cursor-blink';
import type { EngineContext } from './engine-context';
import type {
  ColorOverrides,
  ConfigColors,
  EngineColors,
  GhosttyTerminalConfig,
} from '../../engine/engine-types';
import type { OfficialLayout } from './official-layout';

/** The scrollback byte ceiling under the line limit (ADR 046). */
export const SCROLLBACK_CEILING_BYTES = 32 * 1024 * 1024;
/** History in lines when the config gives none (ADR 046, ADR 047). */
export const DEFAULT_SCROLLBACK_LINES = 10000;
/** webtty's default foreground, used when the theme leaves it unset. */
export const FALLBACK_FOREGROUND = 0xcccccc;
/** webtty's default background, used when the theme leaves it unset. */
export const FALLBACK_BACKGROUND = 0x000000;
/** DEC private mode 12, AT&T cursor blink (ATT610). */
const MODE_CURSOR_BLINK = 12;
/** Grapheme clustering, on by default. */
const MODE_GRAPHEME_CLUSTER = 2027;

/** The scratch slots the config declares on the shared context. */
export function configSlots(L: OfficialLayout) {
  return {
    palette: [256 * L.colors.rgbSize, 8],
  } as const;
}

/** The names of the config's scratch slots. */
export type ConfigSlot = keyof ReturnType<typeof configSlots>;

/** Writes 0xRRGGBB as a GhosttyColorRgb at `ptr`. */
export function writeRgb(ctx: EngineContext, ptr: number, rgb: number): void {
  const u8 = ctx.u8();
  const C = ctx.L.colors;
  u8[ptr + C.r] = (rgb >>> 16) & 0xff;
  u8[ptr + C.g] = (rgb >>> 8) & 0xff;
  u8[ptr + C.b] = rgb & 0xff;
}

/** The configuration and the cursor blink of one terminal. */
export class EngineConfig {
  private readonly ctx: EngineContext<ConfigSlot>;
  // The blink DECSCUSR set, or the default while it has not set one; DEC mode 12 is
  // ignored, so Ghostty's mode bit is put back to it after every write (ADR 049).
  private blinkDefault = false;
  private blinkIsDefault = true;
  private blink = false;
  private blinkCarry = '';
  // The default colours `apply` set, which OSC 110/111/112 restore (ADR 073)
  private defaults: EngineColors = {
    foreground: FALLBACK_FOREGROUND,
    background: FALLBACK_BACKGROUND,
    cursor: null,
  };
  // The colours `overrides` was last worked out from
  private colors?: EngineColors;
  // Ghostty's own palette, read before the first change of it (ADR 078)
  private builtInPalette?: Uint8Array;
  private overrides: ColorOverrides = { foreground: null, background: null, cursor: null };

  constructor(ctx: EngineContext<ConfigSlot>) {
    this.ctx = ctx;
  }

  /** Applies a new terminal's config: scrollback, default modes, cursor and colours. */
  apply(config: GhosttyTerminalConfig | undefined): void {
    const { L, at } = this.ctx;
    // Scrollback in lines under a 32 MiB ceiling (ADR 046). Whichever limit is reached
    // first applies. 0 bytes would disable scrollback and a NULL byte limit would
    // remove the ceiling, so neither is ever passed; NULL lines removes the line limit.
    const lines = config?.scrollbackLines ?? DEFAULT_SCROLLBACK_LINES;
    this.ctx.dv().setUint32(at.u32, SCROLLBACK_CEILING_BYTES, true);
    this.ctx.setOption(L.opt.SCROLLBACK_MAX_BYTES, at.u32, 'SCROLLBACK_MAX_BYTES');
    if (lines > 0) this.ctx.dv().setUint32(at.u32, lines, true);
    this.ctx.setOption(L.opt.SCROLLBACK_MAX_LINES, lines > 0 ? at.u32 : 0, 'SCROLLBACK_MAX_LINES');

    // Whether a resize brings scrollback back onto the screen; RIS keeps it (ADR 077)
    this.ctx.dv().setUint8(at.u8, config?.resizePullScrollback === false ? 0 : 1);
    this.ctx.setOption(L.opt.RESIZE_PULL_SCROLLBACK, at.u8, 'RESIZE_PULL_SCROLLBACK');

    // Grapheme clustering (mode 2027) on by default, so RIS keeps it.
    const dv = this.ctx.dv();
    dv.setUint16(at.mode + L.mode.mode, MODE_GRAPHEME_CLUSTER, true);
    dv.setUint8(at.mode + L.mode.value, 1);
    this.ctx.setOption(L.opt.MODE_DEFAULT, at.mode, 'MODE_DEFAULT 2027');

    // The configured cursor, which DECSCUSR Ps 0 and RIS restore (ADR 049).
    this.setDefaultCursor(config?.cursorStyle ?? 'block', config?.cursorBlink ?? false);
    this.applyColors(config);
  }

  /** The cursor DECSCUSR Ps 0 and RIS restore; shown at once while the app set none. */
  setDefaultCursor(style: RenderStateCursor['style'], blink: boolean): void {
    const { L, at } = this.ctx;
    this.ctx.dv().setInt32(at.u32, L.defaultCursorStyle[style], true);
    this.ctx.setOption(L.opt.DEFAULT_CURSOR_STYLE, at.u32, 'DEFAULT_CURSOR_STYLE');
    this.ctx.u8()[at.u8] = blink ? 1 : 0;
    this.ctx.setOption(L.opt.DEFAULT_CURSOR_BLINK, at.u8, 'DEFAULT_CURSOR_BLINK');
    this.blinkDefault = blink;
    if (this.blinkIsDefault) this.blink = blink;
    this.syncBlink();
    // The cursor is read from the render state, which only a content change refreshes.
    this.ctx.generation++;
  }

  /** Replaces the configured colours; the ones the app set stay over them (ADR 078). */
  setColors(colors: ConfigColors): void {
    this.applyColors(colors);
    // The overrides were worked out against the colours before
    this.colors = undefined;
    // Decoded cells carry the default colours and the palette
    this.ctx.generation++;
  }

  /** Follows DECSCUSR in output that was just written, then puts mode 12 back. */
  afterWrite(text: string): void {
    const scan = scanCursorBlink(text, this.blinkCarry);
    this.blinkCarry = scan.carry;
    if (scan.ps !== undefined) {
      this.blinkIsDefault = scan.ps === 0;
      this.blink = scan.ps === 0 ? this.blinkDefault : scan.ps % 2 === 1;
    }
    this.syncBlink();
  }

  /**
   * Which of the colours `now` the app changed from the configured ones; the same object
   * while `now` is. (ADR 073)
   */
  colorOverrides(now: EngineColors): ColorOverrides {
    if (now === this.colors) return this.overrides;
    const { foreground, background, cursor } = this.defaults;
    this.colors = now;
    this.overrides = {
      foreground: now.foreground === foreground ? null : now.foreground,
      background: now.background === background ? null : now.background,
      cursor: now.cursor === cursor ? null : now.cursor,
    };
    return this.overrides;
  }

  /**
   * Foreground and background are always both set: Ghostty's render state copies the
   * default colours only when both are set (render.zig `bg_fg`), otherwise it keeps
   * white on black and ignores the given colour, OSC 10/11 and DECSCNM. An unset one
   * falls back to webtty's default.
   */
  private applyColors(config: ConfigColors | undefined): void {
    const { L, at } = this.ctx;
    const setColor = (option: number, value: number, what: string) => {
      writeRgb(this.ctx, at.u32, value);
      this.ctx.setOption(option, at.u32, what);
    };
    const foreground = config?.fgColor ?? FALLBACK_FOREGROUND;
    const background = config?.bgColor ?? FALLBACK_BACKGROUND;
    setColor(L.opt.COLOR_FOREGROUND, foreground, 'COLOR_FOREGROUND');
    setColor(L.opt.COLOR_BACKGROUND, background, 'COLOR_BACKGROUND');
    // Ghostty keeps 24 bits; a theme colour with an alpha parses to more
    this.defaults = {
      foreground: foreground & 0xffffff,
      background: background & 0xffffff,
      cursor: config?.cursorColor === undefined ? null : config.cursorColor & 0xffffff,
    };
    if (!config) return;
    if (config.cursorColor !== undefined) {
      setColor(L.opt.COLOR_CURSOR, config.cursorColor, 'COLOR_CURSOR');
    } else this.ctx.setOption(L.opt.COLOR_CURSOR, 0, 'COLOR_CURSOR');
    const palette = config.palette ?? [];
    const entries = palette
      .map((value, i) => ({ value, i }))
      .filter((e): e is { value: number; i: number } => e.i < 16 && e.value !== undefined);
    if (entries.length === 0 && !this.builtInPalette) return;
    // Unset entries and 16-255 keep Ghostty's default palette.
    this.builtInPalette ??= this.readPalette();
    this.ctx.u8().set(this.builtInPalette, at.palette);
    for (const { value, i } of entries) writeRgb(this.ctx, at.palette + i * L.colors.rgbSize, value);
    this.ctx.setOption(L.opt.COLOR_PALETTE, at.palette, 'COLOR_PALETTE');
  }

  /** A copy of the default palette the terminal has now. */
  private readPalette(): Uint8Array {
    const { L, at, ex, term } = this.ctx;
    const rc = ex.ghostty_terminal_get(term, L.tdata.COLOR_PALETTE_DEFAULT, at.palette);
    if (rc !== 0) throw new Error(`libghostty-vt COLOR_PALETTE_DEFAULT failed: ${rc}`);
    return this.ctx.u8().slice(at.palette, at.palette + 256 * L.colors.rgbSize);
  }

  /**
   * Puts Ghostty's mode 12 bit, which its render state reports as the cursor blink,
   * back to the blink DECSCUSR set. Ghostty with `cursor-style-blink` set ignores mode
   * 12 (`setMode` in its `termio/stream_handler.zig`), and webtty's `cursorStyleBlink`
   * is always set, so a program's `CSI ? 12 l` (vim's `t_ve`) no longer stops the
   * blink for good. (webtty, ADR 049)
   */
  private syncBlink(): void {
    if (this.ctx.getMode(MODE_CURSOR_BLINK) === this.blink) return;
    this.ctx.setMode(MODE_CURSOR_BLINK, this.blink);
  }
}
