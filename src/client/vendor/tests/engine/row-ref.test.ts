import { describe, expect, test } from 'bun:test';
import { blankCell, RowRef, setRgb } from '../../engine/row-ref';

// The decoded row (ADR 061): blank cells, colour writes and the text of one cell.

describe('row-ref', () => {
  test('a blank cell is an empty, narrow, unstyled cell; each call is a new object', () => {
    expect(blankCell()).toEqual({
      codepoint: 0,
      fg_r: 0,
      fg_g: 0,
      fg_b: 0,
      bg_r: 0,
      bg_g: 0,
      bg_b: 0,
      flags: 0,
      width: 1,
      hyperlink_id: 0,
      grapheme_len: 0,
    });
    expect(blankCell()).not.toBe(blankCell());
    const { cells } = new RowRef(3);
    expect(cells).toEqual([blankCell(), blankCell(), blankCell()]);
    expect(cells[0]).not.toBe(cells[1]);
  });

  test('setRgb splits 0xRRGGBB colours into the channels', () => {
    const cell = blankCell();
    setRgb(cell, 0x123456, 0xabcdef);
    expect([cell.fg_r, cell.fg_g, cell.fg_b]).toEqual([0x12, 0x34, 0x56]);
    expect([cell.bg_r, cell.bg_g, cell.bg_b]).toEqual([0xab, 0xcd, 0xef]);
  });

  test.each([
    ['a grapheme string', 0, 'é'],
    ['the codepoint', 1, '😀'],
    ['a space for an empty cell', 2, ' '],
    ['a space outside the row', 3, ' '],
  ])('grapheme reads %s', (_what, col, expected) => {
    const row = new RowRef(3);
    row.cells[0].codepoint = 0x65;
    row.cells[1].codepoint = 0x1f600;
    row.graphemes = new Map([[0, 'é']]);
    expect(row.grapheme(col)).toBe(expected);
    row.graphemes = null;
    expect(row.grapheme(0)).toBe('e');
  });
});
