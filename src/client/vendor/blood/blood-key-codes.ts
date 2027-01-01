// webtty (ADR 079), not from upstream.
// The Blood engine's key codes (constants): the number `vtw_key` takes for each `Key`: a
// character for the keys that type one, and ranges above Unicode for the named keys, the
// function keys and the keypad.

import { Key } from '../engine/key-types';

const NAMED = 0x110000;
const FUNCTION = 0x110100;
const KEYPAD = 0x110200;

/** For the keys that have no code: Shift, the media keys and the like. */
export const NO_KEY = -1;

/** What each key types on a US keyboard, for an event that comes without its text. */
const CHARACTERS: Partial<Record<Key, string>> = {
  [Key.GRAVE]: '`',
  [Key.BACKSLASH]: '\\',
  [Key.BRACKET_LEFT]: '[',
  [Key.BRACKET_RIGHT]: ']',
  [Key.COMMA]: ',',
  [Key.EQUAL]: '=',
  // The extra keys of other keyboards have no fixed character, only the event's
  [Key.INTL_BACKSLASH]: '§',
  [Key.INTL_RO]: '§',
  [Key.INTL_YEN]: '¥',
  [Key.MINUS]: '-',
  [Key.PERIOD]: '.',
  [Key.QUOTE]: "'",
  [Key.SEMICOLON]: ';',
  [Key.SLASH]: '/',
  [Key.SPACE]: ' ',
};

/** The named keys in the order of the wrapper's numbers. */
const NAMED_KEYS = [
  Key.ENTER,
  Key.TAB,
  Key.BACKSPACE,
  Key.ESCAPE,
  Key.INSERT,
  Key.DELETE,
  Key.LEFT,
  Key.RIGHT,
  Key.UP,
  Key.DOWN,
  Key.HOME,
  Key.END,
  Key.PAGE_UP,
  Key.PAGE_DOWN,
];

/** The keypad in the order of the wrapper's numbers; KP_0 to KP_9 come first. */
const KEYPAD_KEYS = [
  Key.KP_PERIOD,
  Key.KP_DIVIDE,
  Key.KP_MULTIPLY,
  Key.KP_MINUS,
  Key.KP_PLUS,
  Key.KP_ENTER,
  Key.KP_EQUAL,
  Key.KP_SEPARATOR,
  Key.NUMPAD_LEFT,
  Key.NUMPAD_RIGHT,
  Key.NUMPAD_UP,
  Key.NUMPAD_DOWN,
  Key.NUMPAD_PAGE_UP,
  Key.NUMPAD_PAGE_DOWN,
  Key.NUMPAD_HOME,
  Key.NUMPAD_END,
  Key.NUMPAD_INSERT,
  Key.NUMPAD_DELETE,
  Key.NUMPAD_BEGIN,
];

function keyCodes(): Map<Key, number> {
  const codes = new Map<Key, number>();
  for (const [key, text] of Object.entries(CHARACTERS)) codes.set(Number(key), text.charCodeAt(0));
  for (let i = 0; i < 26; i++) codes.set(Key.A + i, 0x61 + i);
  for (let i = 0; i < 10; i++) {
    codes.set(Key.ZERO + i, 0x30 + i);
    codes.set(Key.KP_0 + i, KEYPAD + i);
  }
  for (let i = 1; i <= 25; i++) codes.set(Key.F1 + i - 1, FUNCTION + i);
  for (const [i, key] of NAMED_KEYS.entries()) codes.set(key, NAMED + i);
  for (const [i, key] of KEYPAD_KEYS.entries()) codes.set(key, KEYPAD + 10 + i);
  return codes;
}

/** The code of every key that has one; the rest (Shift, media keys) send nothing. */
export const KEY_CODES: ReadonlyMap<Key, number> = keyCodes();

/** Whether a code is a character, which the text of the event replaces. */
export function isCharacter(code: number): boolean {
  return code >= 0 && code < NAMED;
}

/** Whether a code is a key of the keypad. */
export function isKeypad(code: number): boolean {
  return code >= KEYPAD;
}
