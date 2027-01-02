// webtty (ADR 079), not from upstream.
// The other engine's facade (factory): `Blood` loads Blood's pkg/vt wasm and creates
// terminals on it and encodes keys, as a `TerminalEngine`.

import type { EngineTerminalConfig, TerminalEngine } from '../engine/engine-types';
import type { KeyEventFields } from '../engine/key-types';
import { readWasm } from '../engine/read-wasm';
import { type BloodExports, instantiateBlood } from './blood-context';
import { encodeKey } from './blood-key-encoder';
import { BloodTerminal } from './blood-terminal';

/** A loaded instance of Blood's pkg/vt. */
export class Blood implements TerminalEngine {
  private readonly ex: BloodExports;

  constructor(exports: BloodExports) {
    this.ex = exports;
  }

  /** Loads the wasm from `wasmPath`. */
  static async load(wasmPath: string): Promise<Blood> {
    const module = await WebAssembly.compile(await readWasm(wasmPath));
    return new Blood(await instantiateBlood(module));
  }

  encodeKey(event: KeyEventFields, cursorKeys: boolean): string | null {
    return encodeKey(this.ex, event, cursorKeys);
  }

  createTerminal(cols = 80, rows = 24, config?: EngineTerminalConfig): BloodTerminal {
    return new BloodTerminal(this.ex, cols, rows, config);
  }
}
