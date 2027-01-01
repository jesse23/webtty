import { expect, test } from 'bun:test';
import { KNOWN } from './known';
import { LISTS } from './parts';

const names = KNOWN.flatMap((group) => group.names);

test('every group has a reason and something it is about, and no name is listed twice', () => {
  for (const { why, names } of KNOWN) {
    expect(why.length).toBeGreaterThan(20);
    expect(names.length).toBeGreaterThan(0);
  }
  expect(names.length).toBe(new Set(names).size);
});

test('every listed name is one that the comparison has', () => {
  const all = new Set(
    Object.values(LISTS)
      .flat()
      .map(({ name }) => name),
  );
  const isRun = (name: string) => /^random (output|resizes|shell) \d+$/.test(name);
  expect(names.filter((name) => !isRun(name) && !all.has(name))).toEqual([]);
});
