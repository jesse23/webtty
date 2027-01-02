import { describe, expect, test } from 'bun:test';
import { pointerCell, viewportRowToBufferRow } from './pointer-cell';

describe('pointerCell', () => {
  const cell = { width: 8, height: 16 };

  test.each([
    [0, 0, { x: 0, y: 0 }],
    [7.9, 15.9, { x: 0, y: 0 }],
    [8, 16, { x: 1, y: 1 }],
    [41, 17, { x: 5, y: 1 }],
  ])('(%p, %p) on a canvas at the origin is cell %o', (clientX, clientY, expected) => {
    expect(pointerCell(clientX, clientY, { left: 0, top: 0 }, cell, 0)).toEqual(expected);
  });

  test('measures from the canvas corner', () => {
    expect(pointerCell(110, 66, { left: 100, top: 50 }, cell, 0)).toEqual({ x: 1, y: 1 });
  });

  test('rows start the scroll offset below the canvas top (ADR 043)', () => {
    expect(pointerCell(0, 20, { left: 0, top: 0 }, cell, 6)).toEqual({
      x: 0,
      y: 0,
    });
  });

  test('a position left of or above the grid is a negative cell', () => {
    expect(pointerCell(-1, -1, { left: 0, top: 0 }, cell, 0)).toEqual({ x: -1, y: -1 });
  });
});

describe('viewportRowToBufferRow', () => {
  test.each([
    // At the bottom: the screen follows the scrollback
    [0, 100, 0, 100],
    [5, 100, 0, 105],
    // Scrolled back: rows above the view's depth are scrollback, below it the screen
    [0, 100, 10, 90],
    [9, 100, 10, 99],
    [10, 100, 10, 100],
    [12, 100, 10, 102],
    // A smooth-scroll offset is floored, as the renderer floors it
    [3, 100, 10.7, 93],
    // A negative view never shows rows past the screen
    [3, 100, -2, 103],
  ])(
    'row %p with %p of scrollback, %p back, is buffer row %p',
    (row, scrollback, view, expected) => {
      expect(viewportRowToBufferRow(row, scrollback, view)).toBe(expected);
    },
  );
});
