// Finds where ConPTY's repaint starts in the text on the terminal's screen (util, ADR 077).
// ConPTY keeps its screen only: on a new width it wraps its own rows again, from its top row
// on, while the terminal wraps whole lines, the part in the scrollback included. The two then
// break a long line at different places, so a row of one is not a row of the other. The text
// is the same in both, so it is compared without its line breaks and spaces.

import type { GhosttyCell } from '../vendor/ghostty-web';

/** The first cell of the screen that the repaint draws again. */
export interface ScreenCell {
  row: number;
  col: number;
}

/** This many characters in a row that are the same are no coincidence; fewer count at a row's start only. */
const ENOUGH = 40;

// biome-ignore lint/suspicious/noControlCharactersInRegex: control sequences start with ESC
const SEQUENCE = /\x1b(?:\[[0-?]*[ -/]*[@-~]|\][^\x07\x1b]*(?:\x07|\x1b\\)|[ -/]*[0-~])/g;
/** Where the repaint's rows end: the cursor goes to its place, or shows. */
// biome-ignore lint/suspicious/noControlCharactersInRegex: control sequences start with ESC
const ROWS_END = /\x1b\[(?:[\d;]*H|\?25h)/;

/**
 * The cell of `screen` where the text of `repaint` starts, which begins after the repaint's
 * `CSI H`; null if the repaint is not the rest of the screen, with or without lines after it.
 */
export function repaintStart(screen: (GhosttyCell[] | null)[], repaint: string): ScreenCell | null {
  const end = repaint.search(ROWS_END);
  const rows = (end < 0 ? repaint : repaint.slice(0, end)).replace(SEQUENCE, '');
  const wanted = rows.replace(/\s/g, '');
  if (!wanted) return null;

  let text = '';
  const cells: ScreenCell[] = [];
  screen.forEach((line, row) => {
    line?.forEach(({ width, codepoint }, col) => {
      if (!width || codepoint <= 32) return;
      const char = String.fromCodePoint(codepoint);
      if (/\s/.test(char)) return;
      text += char;
      for (let i = 0; i < char.length; i++) cells.push({ row, col });
    });
  });

  for (let at = 0; at < text.length; at++) {
    const { row, col } = cells[at];
    const length = Math.min(text.length - at, wanted.length);
    const rowStart = at === 0 || cells[at - 1].row < row;
    if (length < ENOUGH && !rowStart) continue;
    if (!text.startsWith(wanted.slice(0, length), at)) continue;
    if (!rowStart) return { row, col };
    // The repaint's blank first rows are the screen's blank rows above the text
    const blank = rows.slice(0, rows.search(/\S/)).split('\n').length - 1;
    const above = at === 0 ? row : row - cells[at - 1].row - 1;
    return { row: row - Math.min(blank, above), col: 0 };
  }
  return null;
}
