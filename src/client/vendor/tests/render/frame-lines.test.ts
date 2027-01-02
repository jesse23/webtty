import { describe, expect, test } from 'bun:test';
import type { EngineCell } from '../../engine/cell-types';
import { type RowSource, rowContent } from '../../terminal/render/frame-lines';
import type { IRenderable } from '../../terminal/render/renderable';

describe('the row a canvas row shows', () => {
  // Two screen rows under three of the scrollback
  const codepoints = [9000, 9100, 9200, 0, 100];
  const buffer = {
    rowAt: (row: number) =>
      codepoints[row] === undefined
        ? null
        : {
            cells: [{ codepoint: codepoints[row] } as EngineCell],
            grapheme: (col: number) => `${row}:${col}`,
          },
  } as unknown as IRenderable;
  const source: RowSource = { buffer, rows: 2, scrollbackLength: 3 };

  // Viewport row y at viewportY 2: rows 0 and 1 are the last two scrollback lines
  test.each([
    [-2, null, undefined],
    [-1, 9000, '0:4'],
    [0, 9100, '1:4'],
    [1, 9200, '2:4'],
    [2, 0, '3:4'],
    [3, 100, '4:4'],
    [4, null, undefined],
  ])('viewport row %p', (y, codepoint, grapheme) => {
    const row = rowContent(source, y, 2);
    expect(row.line?.[0].codepoint ?? null).toBe(codepoint);
    expect(row.grapheme?.(4)).toBe(grapheme);
  });
});
