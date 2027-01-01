import { describe, expect, test } from 'bun:test';
import type { Difference } from './differences';
import { enginePair } from './engines';
import { judge, LISTS, type PartResult, randomParts, runPart } from './parts';
import { report } from './report';

const difference = (name: string): Difference => ({ name, ghostty: 'g', blood: 'b' });
const LIST = [
  { why: 'one', names: ['a', 'b'] },
  { why: 'two', names: ['not run'] },
];
const result = (ran: string[], found: string[]): PartResult => ({
  ran,
  found: found.map(difference),
});

describe('judge', () => {
  test('tells new, gone and known differences apart, over all parts', () => {
    const { fresh, gone, known } = judge([result(['a', 'x'], ['a', 'x']), result(['b'], [])], LIST);
    expect(fresh.map(({ name }) => name)).toEqual(['x']);
    expect(gone).toEqual(['b']);
    expect([...known.values()]).toEqual([['a'], []]);
  });
});

describe('randomParts', () => {
  test('cuts the runs into parts, without a gap', () => {
    expect(randomParts({ output: 25, shell: 5 }, 10, 3)).toEqual([
      { random: 'output', from: 3, runs: 10 },
      { random: 'output', from: 13, runs: 10 },
      { random: 'output', from: 23, runs: 5 },
      { random: 'shell', from: 3, runs: 5 },
    ]);
  });
});

describe('runPart', () => {
  test('a difference of a random run comes with its name, place and shortest input', async () => {
    const pair = await enginePair();
    // Two terminals of which the second loses every letter x
    const make: typeof pair = (cols, rows) => {
      const [ghostty] = pair(cols, rows);
      const [broken] = pair(cols, rows);
      const write = broken.write.bind(broken);
      broken.write = (data) => write(typeof data === 'string' ? data.replaceAll('x', '') : data);
      return [ghostty, broken];
    };
    const { ran, found } = runPart({ random: 'output', from: 1, runs: 5 }, make);
    expect(ran).toEqual([1, 2, 3, 4, 5].map((seed) => `random output ${seed}`));
    expect(found.length).toBeGreaterThan(0);
    expect(found[0].where).toContain('line');
    expect(JSON.stringify(found[0].input)).toContain('x');
    expect(JSON.stringify(found[0].input).length).toBeLessThan(60);
  });

  test('a list gives the names of all its cases', async () => {
    const [ghostty] = [await enginePair()];
    const same: typeof ghostty = (cols, rows) => [ghostty(cols, rows)[0], ghostty(cols, rows)[0]];
    const { ran, found } = runPart({ list: 'scenarios' }, same);
    expect(ran).toEqual(LISTS.scenarios.map(({ name }) => name));
    expect(found).toEqual([]);
  });
});

describe('report', () => {
  const printed = (results: PartResult[]) => {
    const lines: string[] = [];
    const ok = report(results, judge(results, LIST), (line) => lines.push(line));
    return { ok, text: lines.join('\n') };
  };

  test('passes when all is the same or known', () => {
    const { ok, text } = printed([result(['a', 'b', 'c'], ['a', 'b'])]);
    expect(ok).toBe(true);
    expect(text).toContain('compared 3: 1 the same, 2 known, 0 new');
  });

  test('fails for a new difference and for one that is gone', () => {
    expect(printed([result(['a', 'b', 'x'], ['a', 'b', 'x'])])).toMatchObject({ ok: false });
    const { ok, text } = printed([result(['a', 'b'], ['a'])]);
    expect(ok).toBe(false);
    expect(text).toContain('take them out');
  });
});
