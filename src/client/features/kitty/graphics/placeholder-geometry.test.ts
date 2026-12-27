import { describe, expect, test } from 'bun:test';
import type { PlaceholderInput } from '../protocol/placeholder-runs';
import { type PlaceholderBlock, placeholderBlocks, placeholderRect } from './placeholder-geometry';
import { virtualPlacement } from './virtual-placements';

const MARKS = ['\u0305', '\u030d', '\u030e', '\u0310'];
/** `cols` cells of image row `imageRow` from screen column `col`. */
const cells = (imageRow: number, cols = 2, col = 0, fg = 1): PlaceholderInput[] =>
  Array.from({ length: cols }, (_, i) => ({
    col: col + i,
    fg,
    underline: 0,
    text: `\u{10eeee}${MARKS[imageRow]}${MARKS[i]}`,
  }));
const blocksOf = (rows: (PlaceholderInput[] | null)[], first = 0) =>
  placeholderBlocks(first, first + rows.length - 1, (row) => rows[row - first]);

describe('placeholderBlocks', () => {
  test('rows that go on in the next row are one block', () => {
    expect(blocksOf([null, cells(0), cells(1), cells(2), null], -1)).toEqual([
      {
        imageId: 1,
        placementId: 0,
        imageRow: 0,
        imageCol: 0,
        col: 0,
        cols: 2,
        row: 0,
        rows: 3,
      },
    ]);
  });

  test.each([
    ['a row between them', [cells(0), null, cells(1)]],
    ['an image row left out', [cells(0), cells(2)]],
    ['the same image row again', [cells(0), cells(0)]],
    ['another width', [cells(0), cells(1, 1)]],
    ['another column', [cells(0), cells(1, 2, 1)]],
    ['another image', [cells(0), cells(1, 2, 0, 9)]],
  ])('%s starts a new block', (_what, rows) => {
    expect(blocksOf(rows)).toHaveLength(2);
  });

  test('two images side by side are two blocks over the same rows', () => {
    const row = (r: number) => [...cells(r), ...cells(r, 2, 2, 9)];
    expect(blocksOf([row(0), row(1)]).map((b) => [b.imageId, b.col, b.rows])).toEqual([
      [1, 0, 2],
      [9, 2, 2],
    ]);
  });
});

describe('placeholderRect', () => {
  const cell = { width: 10, height: 20 };
  const one = { x: 1, y: 1 };
  const block = (over: Partial<PlaceholderBlock> = {}): PlaceholderBlock => ({
    imageId: 1,
    placementId: 0,
    imageRow: 0,
    imageCol: 0,
    col: 3,
    cols: 4,
    row: 5,
    rows: 2,
    ...over,
  });
  const rect = (
    keys: Record<string, string>,
    size: [number, number],
    over: Partial<PlaceholderBlock> = {},
    scale = one,
    offset = 0,
  ) => {
    const [width, height] = size;
    const bitmap = { width, height };
    const r = placeholderRect(block(over), virtualPlacement(keys, 1), bitmap, cell, scale, offset);
    return r && [r.sx, r.sy, r.sw, r.sh, r.x, r.y, r.dw, r.dh];
  };
  const box = { c: '4', r: '2' }; // 40 x 40 px

  test('an image of the box shape fills it, scaled up or down', () => {
    expect(rect(box, [40, 40])).toEqual([0, 0, 40, 40, 30, 100, 40, 40]);
    expect(rect(box, [80, 80])).toEqual([0, 0, 80, 80, 30, 100, 40, 40]);
    expect(rect(box, [10, 10])).toEqual([0, 0, 10, 10, 30, 100, 40, 40]);
  });

  test('a wide image is centred vertically, a tall one horizontally', () => {
    expect(rect(box, [80, 40])).toEqual([0, 0, 80, 40, 30, 110, 40, 20]);
    expect(rect(box, [20, 40])).toEqual([0, 0, 20, 40, 40, 100, 20, 40]);
  });

  test('a block shows only its own cells of the image', () => {
    const part = { imageRow: 1, imageCol: 2, cols: 1, rows: 1 };
    expect(rect(box, [80, 80], part)).toEqual([40, 40, 20, 40, 30, 100, 10, 20]);
  });

  test('cells beside the image, or past the size of the placement, show nothing', () => {
    expect(rect(box, [20, 40], { cols: 1 })).toBeNull();
    expect(rect(box, [40, 40], { imageCol: 4 })).toBeNull();
    expect(rect(box, [40, 40], { imageRow: 2 })).toBeNull();
    // More cells than the placement has: the image keeps its size
    expect(rect(box, [40, 40], { cols: 9, rows: 9 })?.slice(6)).toEqual([40, 40]);
  });

  test('without c or r the image decides, in device pixels', () => {
    expect(rect({}, [80, 80], {}, { x: 2, y: 2 })).toEqual([0, 0, 80, 80, 30, 100, 40, 40]);
    expect(rect({ c: '2' }, [40, 40])).toEqual([0, 0, 40, 40, 30, 100, 20, 20]);
  });

  test('a source rectangle is what is fitted, clipped to the image', () => {
    const source = { ...box, x: '20', y: '20', w: '20', h: '20' };
    expect(rect(source, [80, 80])).toEqual([20, 20, 20, 20, 30, 100, 40, 40]);
    expect(rect({ ...box, x: '60', y: '60', w: '99', h: '99' }, [80, 80])?.slice(0, 4)).toEqual([
      60, 60, 20, 20,
    ]);
    expect(rect({ ...box, x: '80' }, [80, 80])).toBeNull();
  });

  test('the smooth-scroll offset moves it down', () => {
    expect(rect(box, [40, 40], { row: -1 }, one, 7)?.slice(4, 6)).toEqual([30, -13]);
  });
});
