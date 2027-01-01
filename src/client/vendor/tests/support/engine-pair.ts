// Blood beside the Ghostty of webtty 2 (test support, ADR 079, ADR 081): a terminal of each that gets the same
// bytes, for tests that hold Blood's parts to what Ghostty does.

import type { EngineTerminal, EngineTerminalConfig } from '../../engine/engine-types';
import { loadGhostty } from './ghostty';
import { loadEngine } from './wasm';

/** Runs `ask` on a terminal of each engine and returns both answers. */
export async function askBoth<T>(
  ask: (term: EngineTerminal) => T,
  { cols = 20, rows = 5, config = {} as EngineTerminalConfig } = {},
): Promise<{ blood: T; ghostty: T }> {
  const [blood, ghostty] = await Promise.all([loadEngine(), loadGhostty()]);
  return {
    blood: ask(blood.createTerminal(cols, rows, config)),
    ghostty: ask(ghostty.createTerminal(cols, rows, config)),
  };
}
