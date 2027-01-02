import { describe, expect, test } from 'bun:test';
import { STEPS } from '../vt-compare/browser-steps';
import { type Intended, judge, newEntries } from './intended';
import INTENDED from './intended.json';
import { MORE_STEPS } from './more-steps';

const names = [...STEPS, ...MORE_STEPS].map(([name]) => name);
const entries = INTENDED as Intended[];

test('every step has a name of its own', () => {
  expect(names.length).toBe(new Set(names).size);
});

test('every entry has a reason and names steps that there are', () => {
  for (const { why, steps } of entries) {
    expect(why.length).toBeGreaterThan(20);
    if (steps !== 'all') expect(steps.filter((step) => !names.includes(step))).toEqual([]);
  }
});

describe('newEntries', () => {
  const find = { why: 'the find bar is higher', steps: ['find'] };
  const links = { why: 'links are blue', steps: ['a link'] };

  test('only those that the commit before does not have', () => {
    expect(newEntries([find, links], [find])).toEqual([links]);
    expect(newEntries([find], [find, links])).toEqual([]);
  });

  test('the same step again counts with another reason', () => {
    const again = { ...find, why: 'the find bar is lower again' };
    expect(newEntries([again], [find])).toEqual([again]);
  });
});

describe('judge', () => {
  const find = { why: 'the find bar is higher', steps: ['find', 'find closed'] };
  const font = { why: 'another font', steps: 'all' } as const;

  test.each<[string, string[], Intended[], string[], string[]]>([
    ['nothing differs', [], [], [], []],
    ['a difference nobody named', ['keys'], [], ['keys'], []],
    ['all named', ['find', 'find closed'], [find], [], []],
    ['one more than named', ['find', 'find closed', 'keys'], [find], ['keys'], []],
    ['one named that is the same', ['find'], [find], [], ['find closed']],
    ['all steps may differ', ['keys'], [font], [], []],
    ['all steps may, and none does', [], [font], [], ['all']],
  ])('%s', (_, differ, said, unexpected, missing) => {
    expect(judge(differ, said)).toEqual({ unexpected, missing });
  });
});
