// Resizes with a reflow, and the tab stops (ADR 079): both engines go through the same steps.

import { describe, expect, test } from 'bun:test';
import type { GhosttyTerminal } from '../../../ghostty-web/engine/engine-types';
import { askBoth } from '../../support/engine-pair';

/** The screen's rows as text. */
function screenText(term: GhosttyTerminal): string[] {
  const cells = term.getViewport();
  return Array.from({ length: term.rows }, (_, y) =>
    cells
      .slice(y * term.cols, (y + 1) * term.cols)
      .map(({ width, codepoint }) => (width === 0 ? '' : String.fromCodePoint(codepoint || 32)))
      .join('')
      .trimEnd(),
  );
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
    'tab stops that were cleared': [20, 4, '\x1b[3g', [30, 4], 'a\tb\tc'],
    'tab stops that were cleared, and a new height': [20, 4, '\x1b[3g', [20, 6], 'a\tb'],
    'a tab stop that was set': [20, 4, '\x1b[4G\x1bH', [30, 4], '\ra\tb'],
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
            return { x, y, scrollback: term.getScrollbackLength(), text: screenText(term) };
          },
          { cols, rows, config: { scrollbackLines: 1000, resizePullScrollback } },
        );
        expect(blood).toEqual(ghostty);
      },
    );
  }
});

describe('tab stops', () => {
  test.each([
    ['cleared on the alternate screen', '\x1b[?1049h\x1b[3g\x1b[?1049la\tb'],
    ['cleared before the alternate screen', '\x1b[3g\x1b[?1049h\x1b[Ha\tb'],
  ])('are those of both screens: %s', async (_, output) => {
    const { blood, ghostty } = await askBoth((term) => {
      term.write(output);
      const { x, y } = term.getCursor();
      return [x, y];
    });
    expect(blood).toEqual(ghostty);
  });
});
