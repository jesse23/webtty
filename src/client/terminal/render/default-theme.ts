// Derived from coder/ghostty-web lib/renderer.ts (MIT, see LICENSE and PROVENANCE.md in terminal/).
// The renderer's default colours (constants): what an option's theme leaves unset (ADR 061).
// The text and ANSI colours are not among them: the engine gives each cell its colours.

import type { ITheme } from '../terminal-options';

/** Every theme colour the painters read, so the renderer can spread a partial theme over it. */
export const DEFAULT_THEME = {
  background: '#1e1e1e',
  cursor: '#ffffff',
  cursorAccent: '#1e1e1e',
  // Selection colors: solid colors that replace cell bg/fg when selected
  // Using Ghostty's approach: selection bg = default fg, selection fg = default bg
  selectionBackground: '#d4d4d4',
  selectionForeground: '#1e1e1e',
  // Ghostty's defaults: black on golden yellow, and on soft peach for the selected match
  // (webtty, ADR 055)
  searchBackground: '#ffe082',
  searchForeground: '#000000',
  searchSelectedBackground: '#f2a57e',
  searchSelectedForeground: '#000000',
} satisfies ITheme;

/** The theme's colours the painters draw with. */
export type PaintTheme = typeof DEFAULT_THEME;
