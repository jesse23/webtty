// webtty (ADR 079), not from upstream.
// Loads the other engine (factory): its code is a file of its own in the build, which a page
// fetches only when it runs on Blood.

import type { TerminalEngine } from '../engine/engine-types';

/** Loads the code of the Blood engine, and its wasm from `wasmPath`. */
export async function loadBlood(wasmPath: string): Promise<TerminalEngine> {
  const { Blood } = await import('./blood');
  return Blood.load(wasmPath);
}
