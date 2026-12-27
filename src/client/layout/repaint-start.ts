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

/** This many characters in a row that are the same are no coincidence; fewer have to be all there are. */
const ENOUGH = 40;
/** A repaint of which only the start is here yet has to have this many. */
const ENOUGH_CUT = 200;

// biome-ignore lint/suspicious/noControlCharactersInRegex: control sequences start with ESC
const SEQUENCE = /\x1b(?:\[[0-?]*[ -/]*[@-~]|\][^\x07\x1b]*(?:\x07|\x1b\\)|[ -/]*[0-~])/g;
/** Where the repaint's rows end: the cursor goes to its place, or shows. */
// biome-ignore lint/suspicious/noControlCharactersInRegex: control sequences start with ESC
const ROWS_END = /\x1b\[(?:[\d;]*H|\?25h)/;

/**
 * The cell of `screen` where the text of `repaint` starts, which begins after the repaint's
 * `CSI H`; null if the repaint is not the rest of the screen, with or without lines after it.
 * `height` is how many rows a whole repaint has; `grapheme` reads a cell of more than one
 * codepoint.
 */
export function repaintStart(
  screen: (GhosttyCell[] | null)[],
  repaint: string,
  height: number,
  grapheme: (row: number, col: number) => string,
): ScreenCell | null {
  const end = repaint.search(ROWS_END);
  const rows = (end < 0 ? repaint : repaint.slice(0, end)).replace(SEQUENCE, '');
  const wanted = rows.replace(/\s/g, '');
  // With the cursor hidden all along nothing comes after the rows
  const complete = end >= 0 || rows.split('\n').length >= height;
  if (!wanted || (!complete && wanted.length < ENOUGH_CUT)) return null;

  const { text, cells } = textOf(screen, grapheme);
  let found = -1;
  for (let at = 0; at < text.length; at++) {
    const length = Math.min(text.length - at, wanted.length);
    if (length < ENOUGH && (!startsRow(cells, at) || length < Math.min(text.length, wanted.length)))
      continue;
    if (!text.startsWith(wanted.slice(0, length), at)) continue;
    if (found < 0) found = at;
    // The same rows over and over match early on; the repaint is the last of the screen,
    // unless ConPTY dropped rows at the bottom. One that is cut off cannot tell.
    if (!complete || text.length - at <= wanted.length) {
      found = at;
      break;
    }
  }
  if (found < 0) return null;
  const { row, col } = cells[found];
  if (!startsRow(cells, found)) return { row, col };
  // The repaint's blank first rows are the screen's blank rows above the text
  const blank = rows.slice(0, rows.search(/\S/)).split('\n').length - 1;
  const above = found === 0 ? row : row - cells[found - 1].row - 1;
  return { row: row - Math.min(blank, above), col: 0 };
}

/** The text of `screen` without spaces, and the cell each of its characters is in. */
function textOf(
  screen: (GhosttyCell[] | null)[],
  grapheme: (row: number, col: number) => string,
): { text: string; cells: ScreenCell[] } {
  let text = '';
  const cells: ScreenCell[] = [];
  screen.forEach((line, row) => {
    line?.forEach(({ width, codepoint, grapheme_len }, col) => {
      if (!width || codepoint <= 32) return;
      const whole = grapheme_len > 0 ? grapheme(row, col) : String.fromCodePoint(codepoint);
      const chars = whole.replace(/\s/g, '');
      text += chars;
      for (let i = 0; i < chars.length; i++) cells.push({ row, col });
    });
  });
  return { text, cells };
}

/** Whether the character at `at` is the first one in its row. */
function startsRow(cells: ScreenCell[], at: number): boolean {
  return at === 0 || cells[at - 1].row < cells[at].row;
}
