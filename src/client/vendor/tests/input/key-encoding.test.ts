import { describe, expect, test } from 'bun:test';
import type { KeyEventFields } from '../../engine/key-types';
import { isPrintableKey, plainKeySequence } from '../../terminal/input/key-encoding';

// The keys that the InputHandler sends without the engine's encoder (ADR 047, ADR 061).

const NO_MODS = { shiftKey: false, ctrlKey: false, altKey: false, metaKey: false };

/** A key event with only the named modifiers held. */
function keyEvent(key: string, ...mods: (keyof typeof NO_MODS)[]): KeyEventFields {
  const held = Object.fromEntries(mods.map((mod) => [mod, true]));
  return { key, code: key, ...NO_MODS, ...held };
}

describe('isPrintableKey', () => {
  test.each([
    ['a', [], true],
    ['A', ['shiftKey'], true],
    ['€', ['ctrlKey', 'altKey'], true], // AltGr
    ['@', ['ctrlKey', 'altKey'], true],
    ['€', ['altKey'], true], // Option on a Mac
    ['Å', ['altKey', 'shiftKey'], true],
    ['å', ['altKey', 'metaKey'], false],
    ['å', ['ctrlKey'], false],
    ['@', ['altKey'], false],
    ['Dead', ['altKey'], false],
    ['a', ['ctrlKey'], false],
    ['a', ['altKey'], false],
    ['a', ['metaKey'], false],
    ['a', ['ctrlKey', 'altKey', 'metaKey'], false],
    ['Enter', [], false],
    ['ArrowUp', ['shiftKey'], false],
  ] as [string, (keyof typeof NO_MODS)[], boolean][])('%p with %p is %p', (key, mods, expected) => {
    expect(isPrintableKey(keyEvent(key, ...mods))).toBe(expected);
  });
});

describe('plainKeySequence', () => {
  test('sends CR and ESC for Shift+Enter and Shift+Escape, as xterm does', () => {
    expect(plainKeySequence(keyEvent('Enter', 'shiftKey'))).toBe('\r');
    expect(plainKeySequence(keyEvent('Escape', 'shiftKey'))).toBe('\x1b');
  });

  test('leaves every other key to the encoder', () => {
    for (const code of ['Enter', 'Escape', 'Tab', 'Backspace', 'Home', 'F1']) {
      expect(plainKeySequence(keyEvent(code))).toBeNull();
      expect(plainKeySequence(keyEvent(code, 'ctrlKey'))).toBeNull();
      expect(plainKeySequence(keyEvent(code, 'shiftKey', 'ctrlKey'))).toBeNull();
    }
    for (const code of ['Tab', 'Backspace', 'Home', 'End', 'PageUp', 'F5', 'NumpadEnter']) {
      expect(plainKeySequence(keyEvent(code, 'shiftKey'))).toBeNull();
    }
  });
});
