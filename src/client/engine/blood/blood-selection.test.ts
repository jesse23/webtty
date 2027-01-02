import { describe, expect, test } from 'bun:test';
import { askBoth } from '../../test-support/engine-pair';

const TEXT =
  'one (two) "three" four/five.six:seven\r\n  spaced   \r\n\r\n世界 한국어 e\u0301te\r\n\ttab $HOME a|b';

describe('selection as Ghostty has it', () => {
  test('the word and the line at every cell', async () => {
    const { blood, ghostty } = await askBoth(
      (term) => {
        term.write(TEXT);
        const found: unknown[] = [];
        for (let row = -1; row <= term.getScrollbackLength() + term.rows; row++) {
          for (let col = 0; col < term.cols; col++) {
            found.push([row, col, term.selectWord({ row, col }), term.selectLine({ row, col })]);
          }
        }
        return found;
      },
      { rows: 4 },
    );
    expect(blood).toEqual(ghostty);
  });

  test('the text between any two rows, in both directions', async () => {
    const { blood, ghostty } = await askBoth((term) => {
      term.write(TEXT);
      const last = term.getScrollbackLength() + term.rows - 1;
      const found: string[] = [];
      for (let a = 0; a <= last; a++) {
        for (let b = 0; b <= last; b++) {
          found.push(term.selectionText({ row: a, col: 2 }, { row: b, col: 7 }));
        }
      }
      return found;
    });
    expect(blood).toEqual(ghostty);
  });
});
