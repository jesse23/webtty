// webtty (ADR 079), not from upstream.
// The Blood engine's key encoder (object): the bytes of a key from pkg/vt's encoder, with the
// options that Ghostty's has, and Ghostty's own forms where the two differ.

import type { KeyEncoder } from '../engine/engine-types';
import { Key, KeyEncoderOption, type KeyEvent, Mods } from '../engine/key-types';
import { type BloodExports, withBytes } from './blood-context';
import { isCharacter, isKeypad, KEY_CODES, NO_KEY } from './blood-key-codes';

/** The bits of `vtw_key`'s modes. */
const ALT_ESC = 4;
const MODES: Partial<Record<KeyEncoderOption, number>> = {
  [KeyEncoderOption.CURSOR_KEY_APPLICATION]: 1,
  [KeyEncoderOption.KEYPAD_KEY_APPLICATION]: 2,
  [KeyEncoderOption.ALT_ESC_PREFIX]: ALT_ESC,
  [KeyEncoderOption.MODIFY_OTHER_KEYS_STATE_2]: 8,
};
/** With none of these Ghostty's forms hold; with one, the program asked for a protocol. */
const PROTOCOL_MODES = 2 | 8;
/** Room for one key; the longest sequence is far under it. */
const MAX_BYTES = 128;

/** The characters that Ctrl makes a control byte of; I and M would be Tab and Enter. */
const CONTROL_BYTES = new Set('abcdefghjklnopqrstuvwxyz0123456789 /?\\]^_~'.split(''));
/** The keys that are sent as `CSI 27 ; modifiers ; code ~` with more than Alt. */
const MODIFIED_CODES: Partial<Record<Key, number>> = {
  [Key.ENTER]: 13,
  [Key.ESCAPE]: 27,
  [Key.TAB]: 9,
};

/** The keys that are sent as `CSI code ~`, or `CSI code ; modifiers ~`. */
const TILDE_CODES: Partial<Record<Key, number>> = {
  [Key.CONTEXT_MENU]: 29,
  [Key.F21]: 42,
  [Key.F22]: 43,
  [Key.F23]: 44,
  [Key.F24]: 45,
};

/** xterm's modifier parameter: 1, plus 1 for Shift, 2 for Alt, 4 for Ctrl, 8 for Super. */
function modifierParameter(mods: Mods): number {
  let parameter = 1;
  if (mods & Mods.SHIFT) parameter += 1;
  if (mods & Mods.ALT) parameter += 2;
  if (mods & Mods.CTRL) parameter += 4;
  if (mods & Mods.SUPER) parameter += 8;
  return parameter;
}

/** Whether a character with these modifiers is a control byte: Ctrl alone or with Alt. */
function isControl(mods: Mods, character: string): boolean {
  return (mods & ~Mods.ALT) === Mods.CTRL && CONTROL_BYTES.has(character);
}

/**
 * What Ghostty sends for a key where pkg/vt sends something else, or null where they agree.
 * `character` is the text of a key that types one, '' for the others.
 */
export function ghosttyForm(key: Key, mods: Mods, character: string): string | null {
  const ctrl = (mods & Mods.CTRL) !== 0;
  if (character !== '') {
    // Shift and Super are left out of the parameter
    if (!ctrl) return null;
    if (!(mods & Mods.SUPER) && CONTROL_BYTES.has(character)) {
      if (character !== '~') return null;
      return mods & Mods.ALT ? '\x1b\x1e' : '\x1e';
    }
    return `\x1b[${character.toLowerCase().codePointAt(0)};${mods & Mods.ALT ? 7 : 5}u`;
  }
  if (key === Key.BACKSPACE) return ctrl && mods & Mods.ALT ? '\x1b\b' : null;
  const parameter = modifierParameter(mods);
  // F3 alone is `ESC O R`; with modifiers that form would be a cursor position report
  const tilde = key === Key.F3 && parameter > 1 ? 13 : TILDE_CODES[key];
  if (tilde !== undefined) return parameter > 1 ? `\x1b[${tilde};${parameter}~` : `\x1b[${tilde}~`;
  const code = MODIFIED_CODES[key];
  const plain = mods === Mods.NONE || mods === Mods.ALT || (key === Key.TAB && mods === Mods.SHIFT);
  return code === undefined || plain ? null : `\x1b[27;${parameter};${code}~`;
}

/** Encodes keys without a terminal; the modes are set as options. */
export class BloodKeyEncoder implements KeyEncoder {
  private modes = 0;
  private kittyFlags = 0;

  constructor(private readonly ex: BloodExports) {}

  setOption(option: KeyEncoderOption, value: boolean | number): void {
    if (option === KeyEncoderOption.KITTY_KEYBOARD_FLAGS) {
      this.kittyFlags = Number(value);
      return;
    }
    const bit = MODES[option] ?? 0;
    this.modes = value ? this.modes | bit : this.modes & ~bit;
  }

  encode(event: KeyEvent): Uint8Array {
    const code = KEY_CODES.get(event.key) ?? NO_KEY;
    const types = isCharacter(code);
    let text = isKeypad(code) ? '' : (event.utf8 ?? '');
    // With Ctrl, a letter that is not ASCII counts as the one in its place on a US keyboard
    if (types && !this.kittyFlags && isControl(event.mods, String.fromCodePoint(code))) {
      if ((text.codePointAt(0) ?? 0) > 0x7f) text = '';
    }
    const character = types ? text || String.fromCodePoint(code) : '';
    let { modes } = this;
    let { mods } = event;
    if (!this.kittyFlags && !(modes & PROTOCOL_MODES)) {
      // Without its text (a letter that is not ASCII, a dead key) a key is known by its place
      // on the keyboard, and that is used for Ctrl only
      if (types && text === '' && !isControl(mods, character)) return new Uint8Array(0);
      const form = ghosttyForm(event.key, mods, character);
      if (form !== null) return new TextEncoder().encode(form);
      // The option is about a character with Alt alone: Ctrl+Alt+A and Alt+Enter always have ESC
      if (!types || mods & Mods.CTRL) modes |= ALT_ESC;
      if (isKeypad(code)) mods = Mods.NONE;
    }
    if (code === NO_KEY) return new Uint8Array(0);
    const key = types ? (character.codePointAt(0) ?? code) : code;
    return this.call(key, event.action, mods, modes, new TextEncoder().encode(text));
  }

  private call(
    key: number,
    action: number,
    mods: number,
    modes: number,
    text: Uint8Array,
  ): Uint8Array {
    const { ex, kittyFlags } = this;
    return withBytes(ex, text, (ptr, len) =>
      withBytes(ex, new Uint8Array(MAX_BYTES), (out, size) => {
        const n = ex.vtw_key(key, action, mods, modes, kittyFlags, ptr, len, out, size);
        return new Uint8Array(ex.memory.buffer, out, Math.min(n, size)).slice();
      }),
    );
  }

  /** Nothing to free: the encoder holds no memory of the wasm. */
  dispose(): void {}
}
