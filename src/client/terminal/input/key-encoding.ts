// Derived from coder/ghostty-web lib/input-handler.ts (MIT, see LICENSE and PROVENANCE.md in terminal/).
// The keys that the engine's encoder is not asked for (util): the InputHandler sends these
// itself (ADR 047, ADR 061).

import type { KeyEventFields } from '../../engine/key-types';

/**
 * Whether a key types its character as it is: one character, and no Ctrl, Alt or Meta
 * (Cmd on Mac), except Ctrl+Alt, which is AltGr on some keyboards and types characters, and
 * Alt alone with a character that is not ASCII, which Option types on a Mac (€, å).
 */
export function isPrintableKey(event: KeyEventFields): boolean {
  if (event.ctrlKey && !event.altKey) return false;
  if (event.metaKey || event.key.length !== 1) return false;
  return !event.altKey || event.ctrlKey || event.key.charCodeAt(0) > 127;
}

/**
 * The sequence for a key the engine's encoder does not send as xterm does, or null to
 * encode the key. For Shift+Enter and Shift+Escape the encoder sends Ghostty's
 * modifyOtherKeys `CSI 27;2;13~` and `CSI 27;2;27~`, which most apps do not read; xterm
 * sends CR and ESC, as upstream did. Every other key is encoded: navigation and function
 * keys follow the cursor key mode (Home is `ESC O H` under DECCKM) and the modifiers
 * (Shift+Home is `CSI 1;2 H`). (webtty: upstream sent a fixed table for Enter, Tab,
 * Backspace, Escape, the navigation keys and F1-F12, unmodified or with Shift, which
 * ignored both.)
 */
export function plainKeySequence(event: KeyEventFields): string | null {
  if (!event.shiftKey || event.ctrlKey || event.altKey || event.metaKey) return null;
  if (event.code === 'Enter') return '\r';
  if (event.code === 'Escape') return '\x1b';
  return null;
}
