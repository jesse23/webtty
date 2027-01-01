// webtty (ADR 079), not from upstream.
// The other engine's facade (factory): `Blood` loads Blood's pkg/vt wasm and creates
// terminals and key encoders on it, as `Ghostty` does on libghostty-vt. Every wasm call is in
// engine/blood/.

import { type BloodExports, instantiateBlood } from './engine/blood/blood-context';
import { BloodKeyEncoder } from './engine/blood/blood-key-encoder';
import { BloodTerminal } from './engine/blood/blood-terminal';
import type { GhosttyTerminalConfig, TerminalEngine } from './engine/engine-types';
import { DEFAULT_WASM_LOADER_DEPS, readWasm, type WasmLoaderDeps } from './engine/wasm-loader';

/** A loaded instance of Blood's pkg/vt. */
export class Blood implements TerminalEngine {
  private readonly ex: BloodExports;

  constructor(exports: BloodExports) {
    this.ex = exports;
  }

  /** Loads the wasm from `wasmPath`. */
  static async load(
    wasmPath: string,
    deps: WasmLoaderDeps = DEFAULT_WASM_LOADER_DEPS
  ): Promise<Blood> {
    const module = await WebAssembly.compile(await readWasm(wasmPath, deps));
    return new Blood(await instantiateBlood(module));
  }

  createKeyEncoder(): BloodKeyEncoder {
    return new BloodKeyEncoder(this.ex);
  }

  createTerminal(cols = 80, rows = 24, config?: GhosttyTerminalConfig): BloodTerminal {
    return new BloodTerminal(this.ex, cols, rows, config);
  }
}
