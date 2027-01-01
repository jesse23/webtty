import { describe, expect, test } from 'bun:test';
import {
  isCharacter,
  isKeypad,
  KEY_CODES,
  NO_KEY,
} from '../../../ghostty-web/engine/blood/blood-key-codes';
import { Key } from '../../../ghostty-web/input/key-types';

const code = (key: Key) => KEY_CODES.get(key) ?? NO_KEY;

describe('KEY_CODES', () => {
  test('no two keys share a code, but for the two extra keys of ISO and Japanese boards', () => {
    const codes = [...KEY_CODES].filter(([key]) => key !== Key.INTL_RO).map(([, c]) => c);
    expect(new Set(codes).size).toBe(codes.length);
    expect(code(Key.INTL_RO)).toBe(code(Key.INTL_BACKSLASH));
  });

  test.each([
    [Key.A, true, false],
    [Key.Z, true, false],
    [Key.SPACE, true, false],
    [Key.ENTER, false, false],
    [Key.F25, false, false],
    [Key.KP_0, false, true],
    [Key.NUMPAD_BEGIN, false, true],
    [Key.SHIFT_LEFT, false, false],
  ])('key %p: a character %p, of the keypad %p', (key, character, keypad) => {
    expect(isCharacter(code(key))).toBe(character);
    expect(isKeypad(code(key))).toBe(keypad);
  });
});
