import { describe, expect, test } from 'bun:test';
import type { GhosttyCell } from '../vendor/ghostty-web';
import { repaintStart } from './repaint-start';

/** The rows of a screen that shows `text`; `_` is an empty cell, `漢` takes two. */
const screen = (...text: string[]) =>
  text.map((row) =>
    [...row].flatMap((char) => {
      const cell = { codepoint: char === '_' ? 0 : char.codePointAt(0), width: 1 } as GhosttyCell;
      return char === '漢'
        ? [
            { ...cell, width: 2 },
            { ...cell, codepoint: 0, width: 0 },
          ]
        : [cell];
    }),
  );

const long = 'abcdefghijklmnopqrstuvwxyz0123456789ABCDEFGHIJKLMNOPQRSTUVWXYZ';

describe('repaintStart', () => {
  const cases: [string, string[], string, [number, number] | null][] = [
    ['the whole screen', ['line 1', 'line 2'], 'line 1\r\nline 2', [0, 0]],
    ['a row further down, with a line after it', ['line 1', long], `${long}\r\nline 3`, [1, 0]],
    ['not by a few characters of it', ['line 1', 'line 2'], 'line 2\r\nline 3', null],
    ['rows wrapped at another width', ['abcd', 'efgh', 'ij'], 'efghij\x1b[K\r\n', [1, 0]],
    ['inside a row', [`xyz${long}`], long, [0, 3]],
    ['not inside a row for a few characters', ['xyzab'], 'ab', null],
    ['a row that is not on the screen', ['line 1', 'line 2'], 'line 9', null],
    ['a row that changed further down', ['line 1', 'line 2'], 'line 1\r\nLINE 2', null],
    ['nothing drawn', ['line 1'], '\x1b[K\r\n\x1b[K', null],
    ['nothing on the screen', ['', '____'], 'line 1', null],
    [
      'colours, links and jumps over spaces',
      ['one', 'two  three'],
      '\x1b[1;31mtwo\x1b[2Cth\x1b]8;;http://x\x1b\\ree\x1b[m\x1b[4X',
      [1, 0],
    ],
    [
      'what comes after the rows is not text of the repaint',
      ['one'],
      'one\x1b[1;4H\x1b[?25hmore',
      [0, 0],
    ],
    ['wide characters', [`漢漢${long}`], `漢${long}`, [0, 2]],
    [
      'blank rows above, those the repaint has too',
      ['a', '', '', '', 'b'],
      '\x1b[K\r\n\r\nb',
      [2, 0],
    ],
    ['no more blank rows than the screen has', ['a', '', 'b'], '\r\n\r\n\r\nb', [1, 0]],
  ];
  for (const [name, rows, repaint, cell] of cases) {
    test(name, () => {
      const at = repaintStart(screen(...rows), `${repaint}\x1b[?25h`, 24, () => '');
      expect(at && [at.row, at.col]).toEqual(cell);
    });
  }

  const complete = (text: string) => `${text}\x1b[?25h`;
  const none = () => '';

  test('cells of more than one codepoint are compared whole', () => {
    const rows = screen('>', '⚠ warning', '>');
    rows[1][0] = { ...rows[1][0], grapheme_len: 1 };
    const grapheme = (row: number, col: number) => (row === 1 && col === 0 ? '⚠\ufe0f' : '');
    const repaint = complete('>\r\n⚠\ufe0f warning\r\n>');
    expect(repaintStart(rows, repaint, 24, grapheme)).toEqual({ row: 0, col: 0 });
  });

  test('a prompt in the last row is not the first one when a row between them changed', () => {
    const repaint = complete('>\r\n50%\r\n>');
    expect(repaintStart(screen('>', '49%', '>'), repaint, 24, none)).toBeNull();
  });

  test('of rows that repeat, the repaint is the last ones', () => {
    const rows = Array.from(
      { length: 30 },
      (_, i) => ['Waiting for the server', 'again', ''][i % 3],
    );
    const repaint = complete(rows.slice(15).join('\x1b[K\r\n'));
    expect(repaintStart(screen(...rows), repaint, 24, none)?.row).toBe(15);
  });

  test('rows that ConPTY dropped at the bottom may be missing', () => {
    const rows = [long, 'two', 'three'];
    expect(repaintStart(screen(...rows), complete(`${long}\r\ntwo`), 24, none)?.row).toBe(0);
  });

  test('a repaint that is cut off needs more text', () => {
    const rows = screen(long, long, long, long);
    expect(repaintStart(rows, long, 24, none)).toBeNull();
    expect(repaintStart(rows, `${long}\r\n${long}\r\n${long}\r\n${long}`, 24, none)?.row).toBe(0);
  });

  test('with the cursor hidden, a repaint of all rows is whole without an end', () => {
    const rows = screen('one', 'two');
    expect(repaintStart(rows, 'one\x1b[K\r\ntwo\x1b[K\r\n\x1b[K', 3, none)?.row).toBe(0);
    expect(repaintStart(rows, 'one\x1b[K\r\ntwo\x1b[K\r\n\x1b[K', 4, none)).toBeNull();
  });

  test('of a repaint that is cut off, the first match counts', () => {
    const rows = [long, long, long, long, long, long];
    expect(repaintStart(screen(...rows), rows.slice(2).join('\r\n'), 24, none)?.row).toBe(0);
  });
});
