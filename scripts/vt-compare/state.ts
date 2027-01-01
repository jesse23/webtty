// Everything a terminal holds, as named parts of text lines, and where two of them differ
// (util, ADR 079). This is what the comparison means by "the same".

import type { GhosttyTerminal } from '../../src/client/vendor/ghostty-web';

/**
 * The modes that change what the terminal shows or sends. The others, such as DEC 1047 and
 * ANSI 12, only have a report, which the questions in cases.ts ask for.
 */
const DEC_MODES = [
  1, 5, 6, 7, 9, 12, 25, 66, 69, 1000, 1002, 1003, 1004, 1005, 1006, 1007, 1015, 1016, 2004, 2026,
  2027, 2031, 2048, 5522,
];
const ANSI_MODES = [2, 4, 20];

/** A terminal's parts by name; each is a list of lines. */
export type State = Record<string, string[]>;

type Cells = NonNullable<ReturnType<GhosttyTerminal['getLine']>>;

/** One row as `style"text"` runs: colours and flags of each run, its link and its text. */
function rowText(cells: Cells, text: (x: number) => string, link: (x: number) => string | null) {
  let out = '';
  let style = '';
  for (let x = 0; x < cells.length; x++) {
    const c = cells[x];
    const fg = (c.fg_r << 16) | (c.fg_g << 8) | c.fg_b;
    const bg = (c.bg_r << 16) | (c.bg_g << 8) | c.bg_b;
    const uri = c.hyperlink_id ? ` ${link(x)}` : '';
    const now = `${fg.toString(16)}/${bg.toString(16)}/${c.flags}${uri}`;
    if (now !== style) {
      out += `‹${now}›`;
      style = now;
    }
    // A cell the program wrote a space to and one it never wrote look the same
    const own = c.grapheme_len ? text(x) : c.codepoint ? String.fromCodePoint(c.codepoint) : ' ';
    // The second half of a wide character has no text; one left over from an erase is a blank
    const half = c.width === 0 && cells[x - 1]?.width === 2;
    if (!half) out += c.width === 2 ? `[${own}]` : own;
  }
  return out;
}

/** The screen and the cursor, which every step of a random run compares. */
export function screenState(term: GhosttyTerminal): State {
  term.update();
  const { x, y, visible, style } = term.getCursor();
  return {
    screen: Array.from({ length: term.rows }, (_, row) =>
      rowText(
        term.getLine(row) ?? [],
        (col) => term.getGraphemeString(row, col),
        (col) => term.getHyperlinkUri(row, col),
      ),
    ),
    cursor: [`${x},${y} ${style}${visible ? '' : ' hidden'}`],
  };
}

/** What a press, a drag and a move of the mouse send now. */
function mouseReports(term: GhosttyTerminal): string {
  const size = { screenWidth: term.cols * 8, screenHeight: term.rows * 16 };
  const padding = { paddingTop: 0, paddingRight: 0, paddingBottom: 0, paddingLeft: 0 };
  term.setMouseGeometry({ ...size, cellWidth: 8, cellHeight: 16, ...padding });
  const send = (action: 'press' | 'motion', x: number, button: 'left' | null) => {
    const anyButtonPressed = button !== null;
    const bytes = term.encodeMouse({ action, button, mods: 0, x, y: 20, anyButtonPressed });
    return new TextDecoder('latin1').decode(bytes);
  };
  const sent = [send('press', 4, 'left'), send('motion', 12, 'left'), send('motion', 20, null)];
  return JSON.stringify(sent);
}

/** The text of the rows that jumps to earlier prompts land on, whatever their numbers are. */
function jumps(term: GhosttyTerminal, length: number): string[] {
  return [-1, -2, -3, -10].map((delta) => {
    const row = term.promptJumpRow(length, delta);
    if (row === null) return 'none';
    const cells = row < length ? term.getScrollbackLine(row) : term.getLine(row - length);
    return (cells ?? []).map(({ codepoint }) => String.fromCodePoint(codepoint || 32)).join('');
  });
}

/** All of it, the scrollback too. */
export function fullState(term: GhosttyTerminal): State {
  const state = screenState(term);
  const length = term.getScrollbackLength();
  const on = (modes: number[], ansi: boolean) =>
    modes.filter((mode) => term.getMode(mode, ansi)).join(' ');
  return {
    ...state,
    scrollback: Array.from({ length }, (_, row) =>
      rowText(
        term.getScrollbackLine(row) ?? [],
        (col) => term.getScrollbackGraphemeString(row, col),
        (col) => term.getScrollbackHyperlinkUri(row, col),
      ),
    ),
    wrapped: [
      // The first row has none before it, and a full-screen program draws its rows anew, so
      // what an engine says of those means nothing
      term.isAlternateScreen()
        ? ''
        : Array.from({ length: length + term.rows - 1 }, (_, i) => i + 1)
            .filter((row) => term.isRowWrapped(row))
            .join(' '),
    ],
    modes: [`DEC ${on(DEC_MODES, false)}`, `ANSI ${on(ANSI_MODES, true)}`],
    alternate: [String(term.isAlternateScreen())],
    colours: [JSON.stringify(term.getColorOverrides())],
    prompt: [String(term.cursorAtPrompt())],
    jumps: jumps(term, length),
    mouse: [mouseReports(term)],
  };
}

/** Where two states differ: the part, the first line that does, and both of it. */
export interface Mismatch {
  part: string;
  line: number;
  ghostty: string;
  blood: string;
}

/** Every line that differs, part by part. */
export function mismatches(ghostty: State, blood: State): Mismatch[] {
  const all: Mismatch[] = [];
  for (const part of Object.keys(ghostty)) {
    const [a, b] = [ghostty[part], blood[part]];
    const length = Math.max(a.length, b.length);
    for (let line = 0; line < length; line++) {
      if (a[line] === b[line]) continue;
      all.push({ part, line, ghostty: a[line] ?? '(no line)', blood: b[line] ?? '(no line)' });
    }
  }
  return all;
}
