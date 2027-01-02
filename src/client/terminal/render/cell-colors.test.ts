import { describe, expect, test } from 'bun:test';
import { CellFlags, type EngineCell } from '../../engine/cell-types';
import { cell } from '../../test-support/painted-cell';
import { cellBackground, cellForeground, rgbToCSS } from './cell-colors';
import { DEFAULT_THEME as theme } from './default-theme';

describe('cell colours', () => {
  test('rgbToCSS writes the canvas colour', () => {
    expect(rgbToCSS(1, 2, 3)).toBe('rgb(1, 2, 3)');
  });

  // The selection over a search match (the selected one in its own colour) over the cell
  test.each([
    ['selected', true, 0, cell(), theme.selectionBackground],
    ['selected over a match', true, 2, cell(), theme.selectionBackground],
    ['a match', false, 1, cell(), theme.searchBackground],
    ['the selected match', false, 2, cell(), theme.searchSelectedBackground],
    ['its own', false, 0, cell(), 'rgb(0, 0, 90)'],
    ['inverse: its foreground', false, 0, cell(CellFlags.INVERSE), 'rgb(200, 0, 0)'],
    ['default black: none', false, 0, cell(0, { bg_b: 0 }), null],
    ['inverse of a black foreground: none', false, 0, cell(CellFlags.INVERSE, { fg_r: 0 }), null],
  ] as const)('background: %s', (_name, selected, match, c, expected) => {
    expect(cellBackground(c, selected, match, theme)).toBe(expected);
  });

  test("background: only the app's own default is left unfilled, not black (ADR 073)", () => {
    const at = (c: EngineCell) => cellBackground(c, false, 0, theme, 0x00005a);
    expect(at(cell())).toBeNull();
    expect(at(cell(0, { bg_b: 0 }))).toBe('rgb(0, 0, 0)');
    expect(at(cell(CellFlags.INVERSE))).toBe('rgb(200, 0, 0)');
  });

  test('background: the colour the row is already filled with is not filled again', () => {
    const at = (c: EngineCell, selected = false) =>
      cellBackground(c, selected, 0, theme, undefined, 0x00005a);
    expect(at(cell())).toBeNull();
    expect(at(cell(0, { bg_b: 0 }))).toBeNull();
    expect(at(cell(), true)).toBe(theme.selectionBackground);
    expect(at(cell(CellFlags.INVERSE))).toBe('rgb(200, 0, 0)');
  });

  test.each([
    ['selected', true, 0, cell(), theme.selectionForeground],
    ['selected over a match', true, 1, cell(), theme.selectionForeground],
    ['a match', false, 1, cell(), theme.searchForeground],
    ['the selected match', false, 2, cell(), theme.searchSelectedForeground],
    ['its own', false, 0, cell(), 'rgb(200, 0, 0)'],
    ['inverse: its background', false, 0, cell(CellFlags.INVERSE), 'rgb(0, 0, 90)'],
  ] as const)('foreground: %s', (_name, selected, match, c, expected) => {
    expect(cellForeground(c, selected, match, theme)).toBe(expected);
  });
});
