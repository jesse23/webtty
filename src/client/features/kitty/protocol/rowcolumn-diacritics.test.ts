import { describe, expect, test } from 'bun:test';
import { DIACRITIC_COUNT, diacriticNumber } from './rowcolumn-diacritics';

const marks: number[] = [];
for (let cp = 0; cp <= 0x10ffff; cp++) {
  const n = diacriticNumber(cp);
  if (n !== undefined) marks[n] = cp;
}

describe('row and column diacritics', () => {
  test.each([
    [0x0305, 0],
    [0x030d, 1],
    [0x030e, 2],
    [0x0363, 17],
    [0xfe20, 276],
    [0x1d244, 296],
  ])('U+%p stands for %p', (codepoint, number) => {
    expect(diacriticNumber(codepoint)).toBe(number);
  });

  test('there are 297 of them, numbered in codepoint order', () => {
    expect(DIACRITIC_COUNT).toBe(297);
    expect(marks).toHaveLength(297);
    expect(marks).toEqual([...marks].sort((a, b) => a - b));
  });

  test('all are nonspacing marks that normalization leaves alone', () => {
    const fused = new Set<number>();
    for (let cp = 0; cp < 0x30000; cp++) {
      if (cp >= 0xd800 && cp < 0xe000) continue;
      const [, ...rest] = [...String.fromCodePoint(cp).normalize('NFD')];
      for (const ch of rest) fused.add(ch.codePointAt(0) as number);
    }
    for (const cp of marks) {
      const ch = String.fromCodePoint(cp);
      expect(/^\p{Mn}$/u.test(ch)).toBe(true);
      expect(ch.normalize('NFKD')).toBe(ch);
      expect(fused.has(cp)).toBe(false);
    }
  });

  test.each([
    ['a letter', 0x41],
    ['a mark normalization fuses', 0x0301],
    ['a mark below', 0x0323],
    ['a mark newer than Unicode 6.0', 0x1ab0],
  ])('%s stands for nothing', (_what, codepoint) => {
    expect(diacriticNumber(codepoint)).toBeUndefined();
  });
});
