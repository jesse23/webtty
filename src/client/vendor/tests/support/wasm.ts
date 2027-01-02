// The vendored tests' one way to the engine (test support, ADR 064): the path of its wasm, and
// engines built from a single compile, so a test file that opens many terminals does not
// compile the wasm for each one.

import path from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { Blood } from '../../blood/blood';
import { type BloodExports, instantiateBlood } from '../../blood/blood-context';
import type { TerminalEngine } from '../../engine/engine-types';

const VENDOR_DIR = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../..');

/** Blood's pkg/vt as the page loads it (ADR 079). */
export const WASM_PATH = path.join(VENDOR_DIR, 'blood', 'blood-vt.wasm');

/** The same as the page's fetch takes it. */
export const WASM_URL = pathToFileURL(WASM_PATH).href;

/** The PTY captures the replay test feeds the engine. */
export const FIXTURES_DIR = path.join(VENDOR_DIR, 'tests', 'fixtures');

let compiled: Promise<WebAssembly.Module> | undefined;

/** The exports of a fresh instance of the wasm, for tests of the parts on it. */
export async function bloodExports(): Promise<BloodExports> {
  compiled ??= Bun.file(WASM_PATH)
    .arrayBuffer()
    .then((bytes) => WebAssembly.compile(bytes));
  return instantiateBlood(await compiled);
}

/** An engine on a fresh instance, with its own memory. */
export async function loadEngine(): Promise<TerminalEngine> {
  return new Blood(await bloodExports());
}
