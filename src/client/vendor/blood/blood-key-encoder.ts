// webtty (ADR 079), not from upstream.
// The Blood engine's key encoder (util): the bytes of a key press from pkg/vt's encoder, and
// Ghostty's own forms where the two differ.

import { type KeyEventFields, Mods } from '../engine/key-types';
import { type BloodExports, withBytes } from './blood-context';
import { CHARACTERS, KEY_CODES, KEYPAD, NO_KEY } from './blood-key-codes';

/** `vtw_key`'s action for a press, and the bits of its modes. */
const PRESS = 1;
const CURSOR_KEYS = 1;
const ALT_ESC = 4;
/** Room for one key; the longest sequence is far under it. */
const MAX_BYTES = 128;

/** The characters that Ctrl makes a control byte of; I and M would be Tab and Enter. */
const CONTROL_BYTES = new Set('abcdefghjklnopqrstuvwxyz0123456789 /?\\]^_~'.split(''));
/** The keys that are sent as `CSI 27 ; modifiers ; code ~` with more than Alt. */
const MODIFIED_CODES = new Map([
  ['Enter', 13],
  ['Escape', 27],
  ['Tab', 9],
]);
/** The keys that are sent as `CSI code ~`, or `CSI code ; modifiers ~`. */
const TILDE_CODES = new Map([
  ['ContextMenu', 29],
  ['F21', 42],
  ['F22', 43],
  ['F23', 44],
  ['F24', 45],
]);

/** The modifiers of an event. The locks are not in its fields, so they are never set. */
function keyMods(event: KeyEventFields): Mods {
  let mods = Mods.NONE;
  if (event.shiftKey) mods |= Mods.SHIFT;
  if (event.ctrlKey) mods |= Mods.CTRL;
  if (event.altKey) mods |= Mods.ALT;
  if (event.metaKey) mods |= Mods.SUPER;
  return mods;
}

/** xterm's modifier parameter: 1, plus 1 for Shift, 2 for Alt, 4 for Ctrl, 8 for Super. */
function modifierParameter(mods: Mods): number {
  let parameter = 1;
  if (mods & Mods.SHIFT) parameter += 1;
  if (mods & Mods.ALT) parameter += 2;
  if (mods & Mods.CTRL) parameter += 4;
  if (mods & Mods.SUPER) parameter += 8;
  return parameter;
}

/** What pkg/vt sends for a character or one of `KEY_CODES`. */
function vtKey(ex: BloodExports, key: number, mods: Mods, cursorKeys: boolean): string {
  const modes = ALT_ESC | (cursorKeys ? CURSOR_KEYS : 0);
  return withBytes(ex, new Uint8Array(MAX_BYTES), (out, size) => {
    const n = ex.vtw_key(key, PRESS, mods, modes, 0, 0, 0, out, size);
    return new TextDecoder().decode(new Uint8Array(ex.memory.buffer, out, Math.min(n, size)));
  });
}

/** A key that types `text`, '' if that is not known; `place` is its character on a US keyboard. */
function characterKey(ex: BloodExports, text: string, place: string, mods: Mods): string {
  // Alt alone would send ESC first only with an option of Ghostty that webtty does not set
  if (!(mods & Mods.CTRL)) return text;
  const character = text || place;
  const isControl = !(mods & Mods.SUPER) && CONTROL_BYTES.has(character);
  // Without its text (a letter that is not ASCII, a dead key) a key is known by its place on
  // the keyboard, and that is used for Ctrl only
  if (text === '' && (!isControl || mods & Mods.SHIFT)) return '';
  // Shift and Super are left out of the parameter
  if (!isControl) return `\x1b[${character.charCodeAt(0)};${mods & Mods.ALT ? 7 : 5}u`;
  if (character === '~') return mods & Mods.ALT ? '\x1b\x1e' : '\x1e';
  // The character has Shift in it already
  return vtKey(ex, character.charCodeAt(0), mods & ~Mods.SHIFT, false);
}

function namedKey(
  ex: BloodExports,
  code: string,
  key: number,
  mods: Mods,
  cursorKeys: boolean,
): string {
  if (code === 'Backspace' && mods & Mods.CTRL && mods & Mods.ALT) return '\x1b\b';
  const parameter = modifierParameter(mods);
  // F3 alone is `ESC O R`; with modifiers that form would be a cursor position report
  const tilde = code === 'F3' && parameter > 1 ? 13 : TILDE_CODES.get(code);
  if (tilde !== undefined) return parameter > 1 ? `\x1b[${tilde};${parameter}~` : `\x1b[${tilde}~`;
  if (key === NO_KEY) return '';
  const modified = MODIFIED_CODES.get(code);
  const plain = mods === Mods.NONE || mods === Mods.ALT || (code === 'Tab' && mods === Mods.SHIFT);
  if (modified !== undefined && !plain) return `\x1b[27;${parameter};${modified}~`;
  return vtKey(ex, key, mods, cursorKeys);
}

/**
 * What a key press sends, '' for nothing, or null for a key that is not encoded at all.
 * `cursorKeys` is DEC mode 1 (DECCKM), which picks SS3 over CSI for the cursor keys.
 */
export function encodeKey(
  ex: BloodExports,
  event: KeyEventFields,
  cursorKeys: boolean,
): string | null {
  const keypad = KEYPAD.get(event.code);
  if (keypad !== undefined) return keypad;
  const mods = keyMods(event);
  const place = CHARACTERS.get(event.code);
  if (place !== undefined) {
    // The lowercase base character, so Ctrl+Shift+A is 0x01 too
    const isAscii = event.key.length === 1 && event.key.charCodeAt(0) < 128;
    return characterKey(ex, isAscii ? event.key.toLowerCase() : '', place, mods);
  }
  const key = KEY_CODES.get(event.code);
  return key === undefined ? null : namedKey(ex, event.code, key, mods, cursorKeys);
}
