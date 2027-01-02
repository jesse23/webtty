import { beforeAll, describe, expect, test } from 'bun:test';
import { CHARACTERS, KEY_CODES, KEYPAD } from '../../blood/blood-key-codes';
import type { TerminalEngine } from '../../engine/engine-types';
import type { KeyEventFields } from '../../engine/key-types';
import { loadGhostty } from '../support/ghostty';
import { GHOSTTY_KEYS } from '../support/ghostty-keys';
import { loadEngine } from '../support/wasm';

/** Every key of either side, so that one missing on a side differs. */
const CODES = [
  ...new Set([...GHOSTTY_KEYS, ...CHARACTERS, ...KEYPAD, ...KEY_CODES].map(([code]) => code)),
];

/** What Shift makes of the characters of a US keyboard that are no letters. */
const SHIFTED = new Map(
  Array.from("1234567890`-=[]\\;',./", (c, i) => [c, '!@#$%^&*()~_+{}|:"<>?'[i]]),
);

let blood: TerminalEngine;
let ghostty: TerminalEngine;
beforeAll(async () => {
  [blood, ghostty] = await Promise.all([loadEngine(), loadGhostty()]);
});

/** A key with the modifiers of `mods`: s(hift), c(trl), a(lt), m(eta). */
function keyEvent(code: string, key: string, mods = ''): KeyEventFields {
  return {
    code,
    key,
    shiftKey: mods.includes('s'),
    ctrlKey: mods.includes('c'),
    altKey: mods.includes('a'),
    metaKey: mods.includes('m'),
  };
}

const ALL_MODS = Array.from({ length: 16 }, (_, bits) =>
  [...'scam'].filter((_, i) => bits & (1 << i)).join(''),
);

/** The `key` of an event that has the character `typed` on a US keyboard. */
const KEY_OF: Record<string, (typed: string, shift: boolean) => string> = {
  'the text of a US keyboard': (typed, shift) =>
    shift ? (SHIFTED.get(typed) ?? typed.toUpperCase()) : typed,
  'the text without Shift': (typed) => typed,
  'no text': () => 'Dead',
  'a text that is not ASCII': () => 'é',
};

describe('keys as Ghostty sends them', () => {
  for (const cursorKeys of [false, true]) {
    for (const [name, keyOf] of Object.entries(KEY_OF)) {
      test(`every key and modifier with ${name}, DECCKM ${cursorKeys}`, () => {
        const sent = (engine: TerminalEngine) =>
          CODES.flatMap((code) =>
            ALL_MODS.map((mods) => {
              const typed = CHARACTERS.get(code);
              const key = typed === undefined ? code : keyOf(typed, mods.includes('s'));
              return `${code} ${mods} ${JSON.stringify(
                engine.encodeKey(keyEvent(code, key, mods), cursorKeys),
              )}`;
            }),
          );
        expect(sent(blood)).toEqual(sent(ghostty));
      });
    }
  }
});

describe('encodeKey', () => {
  const press = (code: string, key = code, mods = '', cursorKeys = false) =>
    blood.encodeKey(keyEvent(code, key, mods), cursorKeys);

  test.each([
    ['ArrowUp', 'ArrowUp', '', '\x1b[A'],
    ['Enter', 'Enter', '', '\r'],
    ['F1', 'F1', '', '\x1bOP'],
    ['F3', 'F3', '', '\x1bOR'],
    ['F3', 'F3', 's', '\x1b[13;2~'],
    ['Enter', 'Enter', 's', '\x1b[27;2;13~'],
    ['Tab', 'Tab', 's', '\x1b[Z'],
    ['Backspace', 'Backspace', 'ca', '\x1b\b'],
    ['KeyC', 'c', 'c', '\x03'],
    ['KeyI', 'i', 'c', '\x1b[105;5u'],
    // The base character, even with Shift
    ['KeyA', 'A', 'cs', '\x01'],
    ['Backquote', '`', '', '`'],
    ['Backquote', '~', 'cs', '\x1e'],
    // With Ctrl a letter that is not ASCII counts as the one in its place
    ['KeyC', 'с', 'c', '\x03'],
    ['KeyC', 'с', 'a', ''],
    // No option of webtty sends ESC before a character with Alt
    ['KeyA', 'a', 'a', 'a'],
    // The character of another layout: Shift is in it already
    ['Digit7', '/', 'cs', '\x1f'],
    ['Numpad1', '1', 'c', '1'],
    ['NumpadEnter', 'Enter', '', '\r'],
    ['CapsLock', 'CapsLock', '', ''],
  ])('%s as %p with %p sends %p', (code, key, mods, sent) => {
    expect(press(code, key, mods)).toBe(sent);
  });

  test('the cursor keys follow DECCKM', () => {
    expect(press('ArrowUp', 'ArrowUp', '', true)).toBe('\x1bOA');
  });

  test.each(['', 'Fn', 'ShiftLeft', 'MediaPlayPause', 'Paste'])('%p is not encoded', (code) => {
    expect(press(code)).toBeNull();
  });

  test('no two named keys share a number', () => {
    const numbers = [...KEY_CODES.values()].filter((number) => number >= 0);
    expect(new Set(numbers).size).toBe(numbers.length);
  });
});
