// Derived from coder/ghostty-web lib/renderer.ts (MIT, see LICENSE and PROVENANCE.md in terminal/).
// The colours of a cell (util, pure): what comes before what for its background and its text
// (the selection, a search match, the cell's own). Called per cell (ADR 061).

import { CellFlags, type EngineCell } from '../../engine/cell-types';
import type { PaintTheme } from './default-theme';

// The last colour `rgbToCSS` wrote: neighbouring cells mostly share theirs
let lastRgb = -1;
let lastCSS = '';

/** A colour from its red, green and blue bytes, as the canvas takes it. */
export function rgbToCSS(r: number, g: number, b: number): string {
  const rgb = (r << 16) | (g << 8) | b;
  if (rgb !== lastRgb) {
    lastRgb = rgb;
    lastCSS = `rgb(${r}, ${g}, ${b})`;
  }
  return lastCSS;
}

/**
 * The colour a cell's background is filled with, or null to leave the row's theme
 * background: the selection over a search match (the selected match in its own colour)
 * over the cell's own background, which INVERSE swaps with its foreground. A cell in
 * `unfilled` (0xRRGGBB) is not filled: black, or the app's default background (ADR 073). Nor
 * is one in `filled`, the opaque colour the row already has: it would change no pixel.
 */
export function cellBackground(
  cell: EngineCell,
  selected: boolean,
  match: 0 | 1 | 2,
  theme: PaintTheme,
  unfilled = 0,
  filled = unfilled,
): string | null {
  // Selection background replaces cell background
  if (selected) return theme.selectionBackground;
  // A search match replaces it too, under the selection as in Ghostty (webtty, ADR 055)
  if (match) return match === 2 ? theme.searchSelectedBackground : theme.searchBackground;
  // When inverted, background becomes foreground
  const inverse = cell.flags & CellFlags.INVERSE;
  const r = inverse ? cell.fg_r : cell.bg_r;
  const g = inverse ? cell.fg_g : cell.bg_g;
  const b = inverse ? cell.fg_b : cell.bg_b;
  // Only draw cell background if it's different from the default
  // This lets the theme background (drawn earlier) show through for default cells
  const rgb = (r << 16) | (g << 8) | b;
  if (rgb === unfilled || rgb === filled) return null;
  return rgbToCSS(r, g, b);
}

/**
 * The colour a cell's text is drawn in: the selection's foreground over a search match's
 * (the selected match's in its own colour) over the cell's own, which INVERSE swaps with
 * its background. A caller's override (the block cursor's accent) comes before all of them.
 */
export function cellForeground(
  cell: EngineCell,
  selected: boolean,
  match: 0 | 1 | 2,
  theme: PaintTheme,
): string {
  if (selected) return theme.selectionForeground;
  if (match) return match === 2 ? theme.searchSelectedForeground : theme.searchForeground;
  // When inverted, foreground becomes background
  const inverse = cell.flags & CellFlags.INVERSE;
  return inverse
    ? rgbToCSS(cell.bg_r, cell.bg_g, cell.bg_b)
    : rgbToCSS(cell.fg_r, cell.fg_g, cell.fg_b);
}
