import { describe, expect, test } from 'bun:test';
import {
  assertPlaceable,
  isVirtual,
  VirtualPlacements,
  virtualPlacement,
} from './virtual-placements';

const make = (imageId: number, p = 0, c = 1) =>
  virtualPlacement({ p: String(p), c: String(c), r: '1' }, imageId);

describe('virtual placements', () => {
  test('U=1 makes a command virtual', () => {
    expect(isVirtual({ U: '1' })).toBe(true);
    expect(isVirtual({ U: '0' })).toBe(false);
    expect(isVirtual({})).toBe(false);
  });

  test('a relative one is refused, and one of unknown size only when it is not virtual', () => {
    const unknown = { width: 0, height: 0 };
    expect(() => assertPlaceable({ U: '1' }, unknown)).not.toThrow();
    expect(() => assertPlaceable({ U: '1', P: '1' }, unknown)).toThrow('cannot be relative');
    expect(() => assertPlaceable({ U: '1', Q: '1' }, unknown)).toThrow('cannot be relative');
    expect(() => assertPlaceable({}, unknown)).toThrow('use C=1');
  });

  test('reads the size and source rectangle, bad values as unset', () => {
    expect(virtualPlacement({ p: '3', c: '4', r: '-2', x: '1.5', w: 'a', h: '9' }, 7)).toEqual({
      imageId: 7,
      placementId: 3,
      cols: 4,
      rows: 0,
      srcX: 1,
      srcY: 0,
      srcW: 0,
      srcH: 9,
    });
  });

  test('finds by placement id, or any placement of the image for 0', () => {
    const table = new VirtualPlacements();
    table.add(make(1, 5));
    table.add(make(1, 6));
    table.add(make(1, 6, 9));
    expect(table.find(1, 6)?.cols).toBe(9);
    expect(table.find(1, 0)?.placementId).toBe(5);
    expect(table.find(1, 7)).toBeUndefined();
    expect(table.find(2, 0)).toBeUndefined();
  });

  test('removal forgets an image with its last placement', () => {
    const table = new VirtualPlacements();
    table.add(make(1, 5));
    table.add(make(1, 6));
    table.add(make(2));
    expect(table.removeWhere((p) => p.placementId === 5)).toBe(true);
    expect(table.removeWhere((p) => p.placementId === 5)).toBe(false);
    expect([table.has(1), table.size]).toEqual([true, 2]);
    table.removeWhere((p) => p.imageId === 1);
    expect([table.has(1), table.size]).toEqual([false, 1]);
    table.clear();
    expect(table.size).toBe(0);
  });
});
