import { describe, expect, test } from 'bun:test';
import { paletteOf } from './blood-palette';

/** Entry `i` of the bytes: 0-15 ANSI, 16 the foreground, 17 the background, 18 the cursor. */
const entry = (bytes: Uint8Array, i: number) => [...bytes.subarray(i * 3, i * 3 + 3)];

describe('paletteOf', () => {
  test('without a theme: gray on black, the cursor in the foreground, all 16 ANSI colours', () => {
    const { fg, bg, bytes } = paletteOf({});
    expect([fg, bg]).toEqual([0xcccccc, 0x000000]);
    expect(bytes).toHaveLength(19 * 3);
    expect(entry(bytes, 1)).toEqual([0xcc, 0x66, 0x66]);
    expect([16, 17, 18].map((i) => entry(bytes, i))).toEqual([
      [0xcc, 0xcc, 0xcc],
      [0, 0, 0],
      [0xcc, 0xcc, 0xcc],
    ]);
  });

  test("the theme's colours are taken, and an unset ANSI colour is Ghostty's", () => {
    const { fg, bg, bytes } = paletteOf({
      fgColor: 0x010203,
      bgColor: 0x040506,
      cursorColor: 0x070809,
      palette: [0x0a0b0c],
    });
    expect([fg, bg]).toEqual([0x010203, 0x040506]);
    expect([0, 1, 16, 17, 18].map((i) => entry(bytes, i))).toEqual([
      [0x0a, 0x0b, 0x0c],
      [0xcc, 0x66, 0x66],
      [1, 2, 3],
      [4, 5, 6],
      [7, 8, 9],
    ]);
  });
});
