import { describe, expect, test } from 'bun:test';
import {
  outsideRect,
  pastDragThreshold,
  rangeBetween,
  verticalOverflow,
} from '../../terminal/selection/selection-coords';

// The selection's coordinate maths, table-driven.

const RECT = { left: 10, top: 20, right: 90, bottom: 100 };

describe('selection coordinates', () => {
  test('rangeBetween puts the start first and counts rows from the top row', () => {
    const a = { col: 4, row: 5 };
    const b = { col: 1, row: 7 };
    const forwards = { startCol: 4, startRow: 3, endCol: 1, endRow: 5 };
    expect(rangeBetween(a, b, 2)).toEqual(forwards);
    expect(rangeBetween(b, a, 2)).toEqual(forwards);
    // On one row, by column
    expect(rangeBetween(a, { col: 1, row: 5 }, 2)).toEqual({
      startCol: 1,
      startRow: 3,
      endCol: 4,
      endRow: 3,
    });
  });

  // [dx, dy, cell width, past]: the threshold is half a cell width
  test.each([
    [0, 0, 8, false],
    [3, 0, 8, false],
    [4, 0, 8, true],
    [3, 3, 8, true],
    [0, -5, 8, true],
  ])('a move of (%p, %p) with %p px cells is past the threshold: %p', (dx, dy, w, past) => {
    expect(pastDragThreshold(dx, dy, w)).toBe(past);
  });

  test.each([
    [50, 50, false],
    [10, 20, false],
    [90, 100, false],
    [9, 50, true],
    [91, 50, true],
    [50, 19, true],
    [50, 101, true],
  ])('(%p, %p) is outside the rectangle: %p', (x, y, outside) => {
    expect(outsideRect(RECT, x, y)).toBe(outside);
  });

  test.each([
    [19, -1],
    [20, 0],
    [100, 0],
    [101, 1],
  ])('a pointer at y %p is past the rectangle by %p', (y, direction) => {
    expect(verticalOverflow(RECT, y)).toBe(direction as -1 | 0 | 1);
  });
});
