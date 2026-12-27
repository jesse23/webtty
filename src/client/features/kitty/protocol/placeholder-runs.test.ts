import { describe, expect, test } from 'bun:test';
import { type PlaceholderInput, placeholderRuns } from './placeholder-runs';

const MARKS = ['\u0305', '\u030d', '\u030e', '\u0310', '\u0312'];
/** A cell at `col` with the marks for `numbers`: row, column, high byte. */
const cell = (col: number, numbers: number[], fg = 42, underline = 0): PlaceholderInput => ({
  col,
  fg,
  underline,
  text: `\u{10eeee}${numbers.map((n) => MARKS[n]).join('')}`,
});
const run = (over: object) => ({
  imageId: 42,
  placementId: 0,
  imageRow: 0,
  imageCol: 0,
  col: 0,
  cols: 1,
  ...over,
});

describe('placeholderRuns', () => {
  test('cells that name neighbouring image cells are one run', () => {
    expect(placeholderRuns([cell(3, [1, 0]), cell(4, [1, 1]), cell(5, [1, 2])])).toEqual([
      run({ imageRow: 1, col: 3, cols: 3 }),
    ]);
    expect(placeholderRuns([])).toEqual([]);
  });

  test('the third mark is the high byte of the id, the underline colour the placement id', () => {
    expect(placeholderRuns([cell(0, [0, 0, 2], 42, 7)])).toEqual([
      run({ imageId: 33554474, placementId: 7 }),
    ]);
    // Past 2^31 an id stays positive
    const high = { col: 0, fg: 0xffffff, underline: 0, text: '\u{10eeee}\u0305\u0305\ua8e5' };
    expect(placeholderRuns([high])[0].imageId).toBe(0xffffffff);
  });

  test('a high byte over 255 is not one', () => {
    const cells = [{ col: 0, fg: 42, underline: 0, text: '\u{10eeee}\u0305\u0305\u{1d244}' }];
    expect(placeholderRuns(cells)).toEqual([run({})]);
  });

  // The protocol's three inheritance rules, from a first cell at row 2, column 1, high byte 1
  test.each([
    ['no marks: row, next column and high byte', []],
    ['the row only: next column and high byte', [2]],
    ['row and column: the high byte', [2, 2]],
    ['all three', [2, 2, 1]],
  ])('inherits with %s', (_what, marks) => {
    expect(placeholderRuns([cell(0, [2, 1, 1]), cell(1, marks)])).toEqual([
      run({ imageId: 42 + 0x1000000, imageRow: 2, imageCol: 1, cols: 2 }),
    ]);
  });

  test.each([
    ['another row', cell(1, [3]), { imageRow: 3 }],
    ['a column that is not the next', cell(1, [2, 3]), { imageRow: 2, imageCol: 3 }],
    [
      'another high byte',
      cell(1, [2, 2, 3]),
      { imageId: 42 + 3 * 0x1000000, imageRow: 2, imageCol: 2 },
    ],
    ['another foreground', cell(1, [], 43), { imageId: 43 }],
    ['another underline colour', cell(1, [], 42, 5), { placementId: 5 }],
    ['a cell between them', cell(2, []), { col: 2 }],
  ])('inherits nothing past %s; what is missing is 0', (_what, second, expected) => {
    const runs = placeholderRuns([cell(0, [2, 1, 1]), second]);
    expect(runs).toHaveLength(2);
    expect(runs[1]).toEqual(run({ col: 1, ...expected }));
  });

  test('a mark that is not a number counts as missing', () => {
    const cells = [cell(0, [1, 0]), { ...cell(1, []), text: '\u{10eeee}\u0301' }];
    expect(placeholderRuns(cells)).toEqual([run({ imageRow: 1, cols: 2 })]);
  });
});
