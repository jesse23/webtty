import { beforeAll, describe, expect, test } from 'bun:test';
import { ghosttyForm } from '../../../ghostty-web/engine/blood/blood-key-encoder';
import type { KeyEncoder } from '../../../ghostty-web/engine/engine-types';
import { KEY_MAP } from '../../../ghostty-web/input/key-map';
import { Key, KeyAction, KeyEncoderOption, Mods } from '../../../ghostty-web/input/key-types';
import { loadBlood, loadGhostty } from '../../support/wasm';

const KEYS = [...new Set(Object.values(KEY_MAP))];
const ALL_MODS = Array.from({ length: 16 }, (_, mods) => mods as Mods);

/** What the keys that type something type on a US keyboard, alone and with Shift. */
const TEXTS = new Map<Key, [string, string]>([
  ...Array.from({ length: 26 }, (_, i): [Key, [string, string]] => {
    const letter = String.fromCharCode(97 + i);
    return [Key.A + i, [letter, letter.toUpperCase()]];
  }),
  ...Array.from(')!@#$%^&*(', (shifted, i): [Key, [string, string]] => [
    Key.ZERO + i,
    [String(i), shifted],
  ]),
  [Key.GRAVE, ['`', '~']],
  [Key.MINUS, ['-', '_']],
  [Key.EQUAL, ['=', '+']],
  [Key.BRACKET_LEFT, ['[', '{']],
  [Key.BRACKET_RIGHT, [']', '}']],
  [Key.BACKSLASH, ['\\', '|']],
  [Key.SEMICOLON, [';', ':']],
  [Key.QUOTE, ["'", '"']],
  [Key.COMMA, [',', '<']],
  [Key.PERIOD, ['.', '>']],
  [Key.SLASH, ['/', '?']],
  [Key.SPACE, [' ', ' ']],
]);

let blood: KeyEncoder;
let ghostty: KeyEncoder;
beforeAll(async () => {
  blood = (await loadBlood()).createKeyEncoder();
  ghostty = (await loadGhostty()).createKeyEncoder();
});

const TEXT_OF: Record<string, (key: Key, mods: Mods) => string | undefined> = {
  'the text of a US keyboard': (key, mods) => TEXTS.get(key)?.[mods & Mods.SHIFT ? 1 : 0],
  'the text without Shift': (key) => TEXTS.get(key)?.[0],
  'no text': () => undefined,
  'a text that is not ASCII': (key) => (TEXTS.has(key) ? 'é' : undefined),
};

describe('keys as Ghostty sends them', () => {
  for (const cursorKeys of [false, true]) {
    for (const [name, textOf] of Object.entries(TEXT_OF)) {
      test(`every key and modifier with ${name}, DECCKM ${cursorKeys}`, () => {
        const sent = (encoder: KeyEncoder) => {
          encoder.setOption(KeyEncoderOption.CURSOR_KEY_APPLICATION, cursorKeys);
          const all: string[] = [];
          for (const key of KEYS) {
            for (const mods of ALL_MODS) {
              const utf8 = textOf(key, mods);
              const bytes = encoder.encode({ key, mods, action: KeyAction.PRESS, utf8 });
              all.push(`${Key[key]} ${mods} ${JSON.stringify(new TextDecoder().decode(bytes))}`);
            }
          }
          return all;
        };
        expect(sent(blood)).toEqual(sent(ghostty));
      });
    }
  }
});

describe('the Blood key encoder', () => {
  const press = (key: Key, mods = Mods.NONE, utf8?: string) =>
    new TextDecoder().decode(blood.encode({ key, mods, action: KeyAction.PRESS, utf8 }));

  test('a key without a code sends nothing', () => expect(press(Key.SHIFT_LEFT)).toBe(''));

  test('Alt sends ESC before a character only with its option', () => {
    blood.setOption(KeyEncoderOption.ALT_ESC_PREFIX, true);
    expect(press(Key.A, Mods.ALT, 'a')).toBe('\x1ba');
    blood.setOption(KeyEncoderOption.ALT_ESC_PREFIX, false);
    expect(press(Key.A, Mods.ALT, 'a')).toBe('a');
  });

  test('the kitty keyboard protocol is used when its flags are set', () => {
    blood.setOption(KeyEncoderOption.KITTY_KEYBOARD_FLAGS, 1);
    expect(press(Key.ESCAPE)).toBe('\x1b[27u');
    blood.setOption(KeyEncoderOption.KITTY_KEYBOARD_FLAGS, 0);
    expect(press(Key.ESCAPE)).toBe('\x1b');
  });
});

describe('ghosttyForm', () => {
  test.each([
    [Key.F3, Mods.NONE, '', null],
    [Key.F3, Mods.SHIFT, '', '\x1b[13;2~'],
    [Key.ENTER, Mods.SHIFT, '', '\x1b[27;2;13~'],
    [Key.TAB, Mods.SHIFT, '', null],
    [Key.BACKSPACE, Mods.CTRL | Mods.ALT, '', '\x1b\b'],
    [Key.I, Mods.CTRL, 'i', '\x1b[105;5u'],
    [Key.A, Mods.CTRL, 'a', null],
  ])('%p with %p', (key, mods, character, form) => {
    expect(ghosttyForm(key, mods as Mods, character)).toBe(form);
  });
});
