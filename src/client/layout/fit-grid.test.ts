import { describe, expect, test } from 'bun:test';
import { fitGrid } from './fit-grid';

const box = (clientWidth: number, clientHeight: number) => ({ clientWidth, clientHeight });
const cell = (width: number, height: number) => ({ width, height });

describe('fitGrid', () => {
  test('uses the whole container width, with no scrollbar reserve', () => {
    // 800px / 10px = exactly 80 columns; a 15px reserve would give 78.
    expect(fitGrid(box(800, 400), cell(10, 20), 0)).toEqual({ cols: 80, rows: 20 });
  });

  test('floors to whole cells', () => {
    expect(fitGrid(box(809, 419), cell(10, 20), 0)).toEqual({ cols: 80, rows: 20 });
    expect(fitGrid(box(799, 399), cell(10, 20), 0)).toEqual({ cols: 79, rows: 19 });
  });

  test('handles fractional cell sizes', () => {
    expect(fitGrid(box(1000, 500), cell(8.4, 17), 0)).toEqual({ cols: 119, rows: 29 });
  });

  test('subtracts the padding on each side, in whole pixels', () => {
    // 800px - 2 x 10px = 780px -> 78 cols; 400px - 2 x 10px = 380px -> 19 rows.
    expect(fitGrid(box(800, 400), cell(10, 20), 10)).toEqual({ cols: 78, rows: 19 });
    expect(fitGrid(box(804, 404), cell(10, 20), 2.5)).toEqual({ cols: 80, rows: 20 });
    expect(fitGrid(box(800, 400), cell(10, 20), -5)).toEqual({ cols: 80, rows: 20 });
  });

  test('never goes below the minimum grid', () => {
    expect(fitGrid(box(5, 5), cell(10, 20), 0)).toEqual({ cols: 2, rows: 1 });
    expect(fitGrid(box(100, 100), cell(10, 20), 60)).toEqual({ cols: 2, rows: 1 });
  });

  test.each([
    ['a cell with no width yet', box(800, 400), cell(0, 20)],
    ['a cell with no height yet', box(800, 400), cell(10, 0)],
    ['a container with no width', box(0, 400), cell(10, 20)],
    ['a container with no height', box(800, 0), cell(10, 20)],
  ])('fits nothing with %s', (_name, container, size) => {
    expect(fitGrid(container, size, 0)).toBeUndefined();
  });
});
