// The combining marks that number the rows and columns of a Unicode placeholder (util, pure,
// ADR 075), as the kitty graphics protocol orders them.
//
// Generated from UnicodeData.txt of Unicode 6.0.0
// (https://www.unicode.org/Public/6.0.0/ucd/UnicodeData.txt), in codepoint order: every
// nonspacing mark (Mn) of combining class 230 and bidi class NSM that has no decomposition
// and is not the second character of another character's canonical decomposition, so
// normalization never fuses it with its base. The version is fixed by the protocol: a later
// one would add marks in between and renumber the rest.

/** The marks as hex codepoints, `+n` standing for the n codepoints after it. */
const RANGES =
  '305 30d+1 310 312 33d+2 346 34a+2 350+2 357 35b 363+12 483+4 592+3 597+2 59c+5 5a8+1 ' +
  '5ab+1 5af 5c4 610+7 657+4 65d+1 6d6+6 6df+3 6e4 6e7+1 6eb+1 730 732+1 735+1 73a 73d ' +
  '73f+2 743 745 747 749+1 7eb+6 7f3 816+3 81b+8 825+2 829+4 951 953+1 f82+1 f86+1 135d+2 ' +
  '17dd 193a 1a17 1a75+7 1b6b 1b6d+6 1cd0+2 1cda+1 1ce0 1dc0+1 1dc3+6 1dcb+1 1dd1+21 1dfe ' +
  '20d0+1 20d4+3 20db+1 20e1 20e7 20e9 20f0 2cef+2 2de0+31 a66f a67c+1 a6f0+1 a8e0+17 aab0 ' +
  'aab2+1 aab7+1 aabe+1 aac1 fe20+6 10a0f 10a38 1d185+4 1d1aa+3 1d242+2';

/** Codepoint → the number it stands for. */
const INDEX = new Map<number, number>();
for (const range of RANGES.split(' ')) {
  const [first, more = '0'] = range.split('+');
  const start = Number.parseInt(first, 16);
  for (let i = 0; i <= Number(more); i++) INDEX.set(start + i, INDEX.size);
}

/** How many numbers the marks can stand for, from 0. */
export const DIACRITIC_COUNT = INDEX.size;

/** The number `codepoint` stands for, or undefined when it is not one of the marks. */
export function diacriticNumber(codepoint: number): number | undefined {
  return INDEX.get(codepoint);
}
