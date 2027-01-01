// webtty (ADR 042, ADR 061), not from upstream.
// What the bindings to the official wasm see of `Ghostty`, the instance they run on (types).

import type { FnTable } from '../fn-table';
import type { OfficialLayout } from './official-layout';
import type { OfficialWasmExports } from './wasm-exports';

/**
 * What the engine's bindings need from the loaded wasm instance, `Ghostty`, so they
 * import this interface instead of the facade (ADR 061).
 */
export interface EngineHost {
  /** The wasm exports. */
  readonly ex: OfficialWasmExports;
  /** The manifest's offsets and enum values, resolved per feature. */
  readonly L: OfficialLayout;
  /** One function table per instance; terminals install their callbacks in it. */
  readonly fnTable: FnTable;
  /** ghostty-web `Key` value → official `GhosttyKey` value. */
  readonly keys: ReadonlyMap<number, number>;
  /** ghostty-web `KeyEncoderOption` → official `GhosttyKeyEncoderOption`. */
  readonly encoderOptions: ReadonlyMap<number, number>;
  /** ghostty-web `KeyAction` → official `GhosttyKeyAction`. */
  readonly keyActions: ReadonlyMap<number, number>;
  /** The official `GhosttyKey` for a key with no translation. */
  readonly unidentifiedKey: number;
  /** Creates an object through a `GhosttyFoo* out` slot and returns its handle. */
  newHandle(what: string, create: (slot: number) => number): number;
}
