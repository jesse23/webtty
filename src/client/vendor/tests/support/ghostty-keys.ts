// The keys as the Ghostty of webtty 2 takes them (test support, ADR 081): the numbers of its
// `Key` enum, which mirrors ghostty/src/input/key.zig, by `KeyboardEvent.code`.

/** The number of every key that webtty encodes. */
export const GHOSTTY_KEYS: ReadonlyMap<string, number> = new Map([
  ...Array.from('ABCDEFGHIJKLMNOPQRSTUVWXYZ', (c, i): [string, number] => [`Key${c}`, 20 + i]),
  ...Array.from({ length: 10 }, (_, i): [string, number] => [`Digit${i}`, 6 + i]),
  ...Array.from({ length: 10 }, (_, i): [string, number] => [`Numpad${i}`, 80 + i]),
  ...Array.from({ length: 24 }, (_, i): [string, number] => [`F${i + 1}`, 121 + i]),
  ['Backquote', 1],
  ['Backslash', 2],
  ['BracketLeft', 3],
  ['BracketRight', 4],
  ['Comma', 5],
  ['Equal', 16],
  ['IntlBackslash', 17],
  ['Minus', 46],
  ['Period', 47],
  ['Quote', 48],
  ['Semicolon', 49],
  ['Slash', 50],
  ['Backspace', 53],
  ['CapsLock', 54],
  ['ContextMenu', 55],
  ['Enter', 58],
  ['Space', 63],
  ['Tab', 64],
  ['Delete', 68],
  ['End', 69],
  ['Home', 71],
  ['Insert', 72],
  ['PageDown', 73],
  ['PageUp', 74],
  ['ArrowDown', 75],
  ['ArrowLeft', 76],
  ['ArrowRight', 77],
  ['ArrowUp', 78],
  ['NumLock', 79],
  ['NumpadAdd', 90],
  ['NumpadDecimal', 95],
  ['NumpadDivide', 96],
  ['NumpadEnter', 97],
  ['NumpadMultiply', 104],
  ['NumpadSubtract', 107],
  ['Escape', 120],
  ['PrintScreen', 147],
  ['ScrollLock', 148],
  ['Pause', 149],
]);

/** Its key encoder: options by number (0 is DECCKM), a press is action 1. */
export interface GhosttyKeyEncoder {
  setOption(option: number, value: boolean): void;
  encode(event: { action: number; key: number; mods: number; utf8?: string }): Uint8Array;
}
