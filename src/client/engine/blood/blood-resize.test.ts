// Resizes with a reflow (ADR 079): both engines go through the same steps.

import { describe, expect, test } from 'bun:test';
import { askBoth } from '../../test-support/engine-pair';
import { viewportCells } from '../../test-support/engine-rows';
import type { EngineTerminal } from '../engine-types';

/** The screen's rows as text. */
function screenText(term: EngineTerminal): string[] {
  const cells = viewportCells(term);
  return Array.from({ length: term.rows }, (_, y) =>
    cells
      .slice(y * term.cols, (y + 1) * term.cols)
      .map(({ width, codepoint }) => (width === 0 ? '' : String.fromCodePoint(codepoint || 32)))
      .join('')
      .trimEnd(),
  );
}

/** The background of each row's cells, each colour with the column it ends at. */
function backgrounds(term: EngineTerminal): string[] {
  const cells = viewportCells(term).map(({ bg_r, bg_g, bg_b }) => `${bg_r},${bg_g},${bg_b}`);
  return Array.from({ length: term.rows }, (_, y) => {
    const row = cells.slice(y * term.cols, (y + 1) * term.cols);
    return [...new Set(row)].map((bg) => `${bg} x${row.lastIndexOf(bg) + 1}`).join(' ');
  });
}

describe('a resize as Ghostty does it', () => {
  const lines = (count: number, width: number) =>
    Array.from({ length: count }, (_, i) => `l${i}`.padEnd(width, '.')).join('\r\n');
  const PROMPT = '\r\n$ ';
  type Step = string | [cols: number, rows: number];

  const CASES: Record<string, [cols: number, rows: number, ...steps: Step[]]> = {
    'narrower and back': [20, 6, lines(12, 18) + PROMPT, [10, 6], [20, 6]],
    'wider, so that lines join': [10, 6, lines(6, 18) + PROMPT, [20, 6]],
    'narrower, with wide characters': [10, 5, `漢字漢字漢\r\nab漢字漢字${PROMPT}`, [5, 5]],
    'wider and taller': [10, 5, lines(9, 18) + PROMPT, [20, 9]],
    'narrower and shorter, then back': [20, 8, lines(12, 18) + PROMPT, [7, 4], [20, 8]],
    'under a full-screen program': [
      20,
      6,
      `${lines(12, 18)}${PROMPT}\x1b[?1049hvim`,
      [10, 6],
      [20, 9],
      '\x1b[?1049l',
    ],
    'taller with a background colour on': [20, 6, `${lines(12, 18)}\x1b[44m`, [20, 11], 'x'],
    'wider with a background colour on': [10, 6, `${lines(12, 18)}\x1b[44m`, [20, 8], 'x'],
    'tab stops that were cleared, and a new height': [20, 4, '\x1b[3g', [20, 6], 'a\tb'],
  };

  for (const resizePullScrollback of [true, false]) {
    test.each(Object.entries(CASES))(
      `%s, scrollback pulled: ${resizePullScrollback}`,
      async (_, [cols, rows, ...steps]) => {
        const { blood, ghostty } = await askBoth(
          (term) => {
            for (const step of steps) {
              if (typeof step === 'string') term.write(step);
              else term.resize(...step);
            }
            term.update();
            const { x, y } = term.getCursor();
            const scrollback = term.getScrollbackLength();
            return { x, y, scrollback, text: screenText(term), colours: backgrounds(term) };
          },
          { cols, rows, config: { scrollbackLines: 1000, resizePullScrollback } },
        );
        expect(blood).toEqual(ghostty);
      },
    );
  }
});
