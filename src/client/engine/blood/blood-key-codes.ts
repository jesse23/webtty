// webtty (ADR 079), not from upstream.
// The keys by `KeyboardEvent.code` (constants): what the character keys and the keypad type,
// and the number `vtw_key` takes for the keys with a name.

const NAMED = 0x110000;
const FUNCTION = 0x110100;

/** For the keys that send nothing, though the browser does not get them either. */
export const NO_KEY = -1;

/** What each key types on a US keyboard, for an event that comes without its text. */
export const CHARACTERS: ReadonlyMap<string, string> = new Map([
  ...Array.from('ABCDEFGHIJKLMNOPQRSTUVWXYZ', (letter): [string, string] => [
    `Key${letter}`,
    letter.toLowerCase(),
  ]),
  ...Array.from('0123456789', (digit): [string, string] => [`Digit${digit}`, digit]),
  ['Backquote', '`'],
  ['Backslash', '\\'],
  ['BracketLeft', '['],
  ['BracketRight', ']'],
  ['Comma', ','],
  ['Equal', '='],
  // The extra key of other keyboards has no fixed character, only the event's
  ['IntlBackslash', '§'],
  ['Minus', '-'],
  ['Period', '.'],
  ['Quote', "'"],
  ['Semicolon', ';'],
  ['Slash', '/'],
  ['Space', ' '],
]);

/** What the keypad sends, whatever the modifiers. */
export const KEYPAD: ReadonlyMap<string, string> = new Map([
  ...Array.from('0123456789', (digit): [string, string] => [`Numpad${digit}`, digit]),
  ['NumpadDecimal', '.'],
  ['NumpadDivide', '/'],
  ['NumpadMultiply', '*'],
  ['NumpadSubtract', '-'],
  ['NumpadAdd', '+'],
  ['NumpadEnter', '\r'],
]);

/** The named keys in the order of the wrapper's numbers. */
const NAMED_KEYS = [
  'Enter',
  'Tab',
  'Backspace',
  'Escape',
  'Insert',
  'Delete',
  'ArrowLeft',
  'ArrowRight',
  'ArrowUp',
  'ArrowDown',
  'Home',
  'End',
  'PageUp',
  'PageDown',
];
const SILENT_KEYS = ['CapsLock', 'ContextMenu', 'NumLock', 'Pause', 'PrintScreen', 'ScrollLock'];

/** The number of every other key that is encoded. */
export const KEY_CODES: ReadonlyMap<string, number> = new Map([
  ...NAMED_KEYS.map((code, i): [string, number] => [code, NAMED + i]),
  ...Array.from({ length: 24 }, (_, i): [string, number] => [`F${i + 1}`, FUNCTION + i + 1]),
  ...SILENT_KEYS.map((code): [string, number] => [code, NO_KEY]),
]);
