// The vendored tests' one way to the official wasm (test support, ADR 064): its path, the
// folders beside it, and Ghostty instances built from a single compile, so a test file
// that opens many terminals does not compile the wasm for each one.

import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { Blood } from '../../ghostty-web/blood';
import { type BloodExports, instantiateBlood } from '../../ghostty-web/engine/blood/blood-context';
import { Ghostty, type TerminalEngine } from '../../ghostty-web/ghostty';

const VENDOR_DIR = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../..');

/** The pinned ghostty-vt folder (wasm, sidecar, signature, licence) the integrity test reads. */
export const GHOSTTY_VT_DIR = path.join(VENDOR_DIR, 'ghostty-vt');

/** The official libghostty-vt wasm every engine test runs on (ADR 042, ADR 047). */
export const WASM_PATH = path.join(GHOSTTY_VT_DIR, 'ghostty-vt-small.wasm');

/** Blood's pkg/vt as the page loads it (ADR 079). */
export const BLOOD_WASM_PATH = path.join(VENDOR_DIR, 'blood-vt', 'blood-vt.wasm');

/** The engine `loadEngine` loads: Blood with `WEBTTY_TEST_ENGINE=blood`, else Ghostty. */
export const TEST_ENGINE = process.env.WEBTTY_TEST_ENGINE === 'blood' ? 'blood' : 'ghostty';

/** The PTY captures the replay test feeds the engine. */
export const FIXTURES_DIR = path.join(VENDOR_DIR, 'tests', 'fixtures');

let compiled: Promise<WebAssembly.Module> | undefined;

/** The wasm, read and compiled on first use and shared by every later call. */
export function compiledWasm(): Promise<WebAssembly.Module> {
  compiled ??= Bun.file(WASM_PATH)
    .arrayBuffer()
    .then((bytes) => WebAssembly.compile(bytes));
  return compiled;
}

/** A fresh instance with its own memory, for tests that wrap or count the raw exports. */
export async function instantiateWasm(): Promise<WebAssembly.Instance> {
  return WebAssembly.instantiate(await compiledWasm(), {});
}

/**
 * A Ghostty on a fresh instance, as `Ghostty.load` builds one (the official wasm imports
 * nothing), without reading and compiling the file again.
 */
export async function loadGhostty(): Promise<Ghostty> {
  const instance = await instantiateWasm();
  return new Ghostty(instance.exports as unknown as ConstructorParameters<typeof Ghostty>[0]);
}

let compiledBlood: Promise<WebAssembly.Module> | undefined;

/** The exports of a fresh instance of Blood's wasm, for tests of the parts on it. */
export async function bloodExports(): Promise<BloodExports> {
  compiledBlood ??= Bun.file(BLOOD_WASM_PATH)
    .arrayBuffer()
    .then((bytes) => WebAssembly.compile(bytes));
  return instantiateBlood(await compiledBlood);
}

/** A Blood on a fresh instance. */
export async function loadBlood(): Promise<Blood> {
  return new Blood(await bloodExports());
}

/**
 * The engine under test, for every test that is about what a terminal does and not about one
 * engine's bindings. `bun run test:blood` runs them all on the other engine. (ADR 079)
 */
export function loadEngine(): Promise<TerminalEngine> {
  return TEST_ENGINE === 'blood' ? loadBlood() : loadGhostty();
}

/** Export call counts by name, filled in by a `countedGhostty` instance. */
export type ExportCalls = Record<string, number>;

/** Wraps one raw export: gets its name and the real function, returns the replacement. */
export type ExportWrapper = (
  name: string,
  fn: (...args: number[]) => number,
) => (...args: number[]) => number;

/** A Ghostty on a fresh instance whose named exports are replaced by `wrap`. */
export async function wrappedGhostty(
  names: readonly string[],
  wrap: ExportWrapper,
): Promise<Ghostty> {
  const real = (await instantiateWasm()).exports as Record<string, unknown>;
  const spy: Record<string, unknown> = { ...real };
  for (const name of names) spy[name] = wrap(name, real[name] as (...args: number[]) => number);
  return new Ghostty(spy as unknown as ConstructorParameters<typeof Ghostty>[0]);
}

/**
 * A Ghostty on a fresh instance whose named exports count their calls, so a test can
 * assert how many times the engine crossed into the wasm for a given read.
 */
export async function countedGhostty(
  names: readonly string[],
): Promise<{ ghostty: Ghostty; calls: ExportCalls }> {
  const calls: ExportCalls = {};
  for (const name of names) calls[name] = 0;
  const ghostty = await wrappedGhostty(names, (name, fn) => (...args: number[]) => {
    calls[name]++;
    return fn(...args);
  });
  return { ghostty, calls };
}
