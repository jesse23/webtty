// webtty (ADR 079), not from upstream.
// The colours a Blood terminal starts with (util): the theme's, webtty's default foreground
// and background, and Ghostty's ANSI colours for what it leaves unset.

import type { ConfigColors } from '../engine-types';

/** webtty's default foreground, used when the theme leaves it unset. */
const FALLBACK_FOREGROUND = 0xcccccc;
/** webtty's default background, used when the theme leaves it unset. */
const FALLBACK_BACKGROUND = 0x000000;

/** Ghostty's ANSI colours, for the ones that a theme leaves unset. */
const ANSI = [
  0x1d1f21, 0xcc6666, 0xb5bd68, 0xf0c674, 0x81a2be, 0xb294bb, 0x8abeb7, 0xc5c8c6, 0x666666,
  0xd54e53, 0xb9ca4a, 0xe7c547, 0x7aa6da, 0xc397d8, 0x70c0b1, 0xeaeaea,
];

/** The default colours, and the bytes `vtw_palette` takes: ANSI, foreground, background, cursor. */
export function paletteOf(colors: ConfigColors): { fg: number; bg: number; bytes: Uint8Array } {
  const fg = (colors.fgColor ?? FALLBACK_FOREGROUND) & 0xffffff;
  const bg = (colors.bgColor ?? FALLBACK_BACKGROUND) & 0xffffff;
  const all = ANSI.map((color, i) => colors.palette?.[i] ?? color);
  all.push(fg, bg, colors.cursorColor ?? fg);
  const bytes = all.flatMap((color) => [(color >> 16) & 0xff, (color >> 8) & 0xff, color & 0xff]);
  return { fg, bg, bytes: Uint8Array.from(bytes) };
}
