// Both engines side by side (test support, ADR 079): a terminal of each that gets the same
// bytes, for tests that hold Blood's parts to what Ghostty does.

import type { GhosttyTerminal, GhosttyTerminalConfig } from '../../ghostty-web/engine/engine-types';
import { loadBlood, loadGhostty } from './wasm';

/** Runs `ask` on a terminal of each engine and returns both answers. */
export async function askBoth<T>(
  ask: (term: GhosttyTerminal) => T,
  { cols = 20, rows = 5, config = {} as GhosttyTerminalConfig } = {},
): Promise<{ blood: T; ghostty: T }> {
  const [blood, ghostty] = await Promise.all([loadBlood(), loadGhostty()]);
  return {
    blood: ask(blood.createTerminal(cols, rows, config)),
    ghostty: ask(ghostty.createTerminal(cols, rows, config)),
  };
}
