import { describe, expect, test } from 'bun:test';
import { placementAt } from './placement-geometry';
import { PlacementTables } from './placement-tables';
import { virtualPlacement } from './virtual-placements';

/** Tables, how often they reported a change, and an image store that records its drops. */
function setup(ids: number[] = [1, 2, 3]) {
  let changes = 0;
  const tables = new PlacementTables(() => changes++);
  const dropped: number[] = [];
  const images = { ids: () => ids, drop: (id: number) => dropped.push(id) };
  const one = { x: 1, y: 1 };
  return {
    tables,
    dropped,
    changes: () => changes,
    place: (id: number, p = 0) =>
      tables.place(placementAt({ p: `${p}` }, id, { absRow: 0, col: 0 }, one)),
    virtual: (id: number, p = 0) => tables.placeVirtual(virtualPlacement({ p: `${p}` }, id)),
    del: (keys: Record<string, string>) => tables.delete(keys, images),
    left: () => [tables.placed.keys(), [1, 2, 3].filter((id) => tables.virtual.has(id))],
  };
}

describe('PlacementTables', () => {
  test('a placement id names one placement of an image, of either kind; 0 names none', () => {
    const t = setup();
    t.virtual(1, 5);
    t.place(1, 5);
    expect(t.left()).toEqual([['1:5'], []]);
    t.virtual(1, 5);
    expect(t.left()).toEqual([[], [1]]);
    t.place(1);
    t.virtual(1);
    expect(t.left()).toEqual([['1:0'], [1]]);
  });

  test('replacing one of the other kind leaves the rest of its image', () => {
    const t = setup();
    t.virtual(1, 5);
    t.virtual(1, 6);
    t.place(1, 5);
    expect(t.tables.virtual.find(1, 5)).toBeUndefined();
    expect(t.tables.virtual.find(1, 6)).toBeDefined();
    t.place(1, 7);
    t.virtual(1, 7);
    expect(t.left()).toEqual([['1:5'], [1]]);
  });

  test('clearing the screen keeps the virtual ones; removing an image does not', () => {
    const t = setup();
    t.place(1);
    t.virtual(1);
    t.tables.clearScreen();
    expect(t.left()).toEqual([[], [1]]);
    t.tables.removeImage(1);
    expect(t.left()).toEqual([[], []]);
  });

  test.each([
    ['nothing named: all on the screen', {}, [[], [1, 2]], []],
    ['A: and the images left unused', { d: 'A' }, [[], [1, 2]], [3]],
    ['i: by id', { d: 'i', i: '1' }, [['3:0'], [2]], []],
    [
      'I with a placement: only when it was the last',
      { d: 'I', i: '1', p: '9' },
      [
        ['1:0', '3:0'],
        [1, 2],
      ],
      [],
    ],
    ['I: by id, freed', { d: 'I', i: '1' }, [['3:0'], [2]], [1]],
    ['R: a range of ids, p ignored', { d: 'R', x: '2', y: '3', p: '9' }, [['1:0'], [1]], [2, 3]],
    [
      'z: not supported',
      { d: 'Z', z: '0' },
      [
        ['1:0', '3:0'],
        [1, 2],
      ],
      [],
    ],
  ])('delete, %s', (_what, keys, left, dropped) => {
    const t = setup();
    t.place(1);
    t.place(3);
    t.virtual(1);
    t.virtual(2);
    t.del(keys as Record<string, string>);
    expect(t.left()).toEqual(left);
    expect(t.dropped).toEqual(dropped);
  });

  test('reports a change only when there was one', () => {
    const t = setup();
    t.virtual(1);
    expect(t.changes()).toBe(1);
    t.del({ d: 'a' });
    t.del({ d: 'i', i: '2' });
    expect(t.changes()).toBe(1);
    t.del({ d: 'i', i: '1' });
    expect(t.changes()).toBe(2);
  });
});
