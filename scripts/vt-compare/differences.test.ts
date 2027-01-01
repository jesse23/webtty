import { describe, expect, test } from 'bun:test';
import type { GhosttyTerminal } from '../../src/client/vendor/ghostty-web';
import { bothWays, differences, printOf, show } from './differences';
import { allText, enginePair } from './engines';
import { KNOWN, PRINTS } from './known';
import { judge, LISTS, runPart } from './parts';

describe('the two engines after the same bytes', () => {
  // The random runs are only in the command, scripts/vt-compare/ab.ts
  test.each(Object.keys(LISTS) as (keyof typeof LISTS)[])(
    'differ only where it is known: %s',
    async (list) => {
      const results = [runPart({ list }, await enginePair())];
      const { fresh, changed, gone } = judge(results, KNOWN, PRINTS);
      expect(fresh).toEqual([]);
      expect(changed).toEqual([]);
      expect(gone).toEqual([]);
    },
  );

  test('every case has a name of its own', () => {
    const names = Object.values(LISTS).flatMap((cases) => cases.map(({ name }) => name));
    expect(new Set(names).size).toBe(names.length);
  });

  test('a case that differs is reported with both answers', async () => {
    let calls = 0;
    const ask = () => calls++;
    const found = differences([{ name: 'n', input: '', ask }], await enginePair());
    const print = printOf(['0', '1']);
    expect(found).toEqual([{ name: 'n', ghostty: '0', blood: '1', print }]);
  });

  test('the print of a difference is another one when a later line or step differs too', async () => {
    const pair = await enginePair();
    // The second terminal gets other text wherever the first gets a capital letter
    const make: typeof pair = (...size) => {
      const [a] = pair(...size);
      const [b] = pair(...size);
      const write = b.write.bind(b);
      b.write = (data) => write(String(data).replace(/[A-Z]/g, '#'));
      return [a, b];
    };
    const printed = (...input: string[]) => differences([{ name: 'n', input }], make)[0];
    const one = printed('A\r\nb', 'c');
    for (const other of [printed('A\r\nB', 'c'), printed('A\r\nb', 'C')]) {
      expect(other.where).toBe(one.where);
      expect(other.print).not.toBe(one.print);
    }
    expect(printed('A\r\nb', 'c')).toEqual(one);
  });

  test('a case may keep the scrollback where it is in a resize', async () => {
    const scrollback: number[] = [];
    const ask = (term: GhosttyTerminal) => scrollback.push(term.getScrollbackLength());
    const one = { name: 'n', input: ['\r\n'.repeat(20), [40, 15]] as const, ask };
    const cases = bothWays([one]);
    differences(cases, await enginePair());
    expect(scrollback).toEqual([6, 6, 11, 11]);
    expect(cases.map(({ name }) => name)).toEqual(['n', 'n, the scrollback not pulled']);
  });
});

describe('show', () => {
  test('makes bytes readable and ignores the order of keys', () => {
    expect(show(Uint8Array.of(27, 91))).toBe('"\\u001b["');
    expect(show({ b: 1, a: [2] })).toBe(show({ a: [2], b: 1 }));
    expect(show(undefined)).toBe('undefined');
  });
});

describe('allText', () => {
  test('reads the scrollback and the screen', async () => {
    for (const term of (await enginePair())(10, 2)) {
      term.write('one\r\ntwo\r\nthree');
      expect(allText(term)).toBe('one\ntwo\nthree');
    }
  });
});
