import { describe, expect, test } from 'bun:test';
import { differences, show } from './differences';
import { allText, enginePair } from './engines';
import { KNOWN } from './known';
import { judge, LISTS, runPart } from './parts';

describe('the two engines after the same bytes', () => {
  // The random runs are only in the command, scripts/vt-compare/ab.ts
  test.each(Object.keys(LISTS) as (keyof typeof LISTS)[])(
    'differ only where it is known: %s',
    async (list) => {
      const { fresh, gone } = judge([runPart({ list }, await enginePair())], KNOWN);
      expect(fresh).toEqual([]);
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
    expect(found).toEqual([{ name: 'n', ghostty: '0', blood: '1' }]);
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
