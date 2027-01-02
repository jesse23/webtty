import { describe, expect, test } from 'bun:test';
import { OverscanBand } from './overscan-band';
import { ROW_INVALID as I, ROW_JOINED as J } from './row-band';

/** A band of 4 rows with 2 of overscan, every row drawn, at the bottom of the scrollback. */
function band() {
  const b = new OverscanBand(2);
  b.setRows(b.rowsFor(4));
  b.moveTo(0, 0, 100, true);
  b.state.fill(J);
  return b;
}

/** An engine of 4 rows of which `dirty` changed. */
const engine = (...dirty: number[]) => ({ rows: 4, isRowDirty: (y: number) => dirty.includes(y) });

describe('OverscanBand', () => {
  test('has the overscan above and below the rows, all of them to be painted', () => {
    const b = new OverscanBand(2);
    expect(b.rowsFor(4)).toBe(8);
    expect(b.setRows(8)).toBe(true);
    expect([...b.state]).toEqual(Array(8).fill(I));
    expect(b.setRows(8)).toBe(false);
    expect(b.origin).toBe(2);
  });

  test('a scroll within the overscan moves nothing and keeps every row', () => {
    const b = band();
    expect(b.moveTo(2, 0, 100, false)).toBe(0);
    expect(b.origin).toBe(2);
    expect([...b.state]).toEqual(Array(8).fill(J));
  });

  test('a scroll past it moves the rows still in view down, and only the new ones are painted', () => {
    const b = band();
    // Three lines back: the band goes one further, half the overscan
    expect(b.moveTo(3, 0, 100, false)).toBe(4);
    expect(b.origin).toBe(6);
    expect([...b.state]).toEqual([I, I, I, I, J, J, J, J]);
  });

  test('a jump, or a full repaint, leaves no row and has nothing to move', () => {
    const far = band();
    expect(far.moveTo(50, 0, 100, false)).toBe(0);
    expect([...far.state]).toEqual(Array(8).fill(I));
    const all = band();
    expect(all.moveTo(1, 0, 100, true)).toBe(0);
    expect(all.origin).toBe(3);
    expect([...all.state]).toEqual(Array(8).fill(I));
  });

  test('a changed row is painted again with the one above, which holds what it drew there', () => {
    const b = band();
    b.changeDirtyRows(engine(2));
    expect([...b.state]).toEqual([J, J, J, I, I, J, J, J]);
  });

  test('a change of the first row reaches the one above it in the scrollback', () => {
    const b = band();
    b.state[1] = 2;
    b.changeDirtyRows(engine(0));
    expect([...b.state]).toEqual([J, I, I, J, J, J, J, J]);
  });
});
