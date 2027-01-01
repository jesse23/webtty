// The Ghostty engine of webtty 2 (test support, ADR 081), which the tests and the comparison
// hold Blood to. It is no part of this version: it comes from the published package
// webtty@2.3.2, a dev dependency under the name `webtty-2`, pinned in bun.lock. Its page
// script holds the whole engine, and runs here without its last statement, which starts the page.

import { createHash } from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import type { TerminalEngine } from '../../engine/engine-types';

/** The `dist/` of webtty 2, relative to the repository. */
export const WEBTTY_2_DIST = 'node_modules/webtty-2/dist';
const SCRIPT = 'client-browser.js';
const WASM = 'ghostty-vt-small.wasm';
/** The sha256 of the files used; another build would need another look at `START` and `CLASS`. */
const SHA256 = {
  [SCRIPT]: 'b5ae7564f88ad34cbcc594eeddf101c26af1b0f96adab8f7023669e5f9ad7edf',
  [WASM]: '88a0576be140e0e2202b8308973f72dc4a218a0802f3223593fadcb816a2101b',
};
const START = /await [\w$]+\([\w$]+\(\)\);\s*$/;
const CLASS = /static async load\(e\)\{return new ([\w$]+)\(await /;

/** What webtty 2 calls `Ghostty`. */
interface GhosttyClass {
  load(wasmUrl: string): Promise<TerminalEngine>;
}

/** Reads a file of webtty 2's `dist`, which has to be the published one. */
function published(dist: string, file: keyof typeof SHA256): Buffer {
  const bytes = fs.readFileSync(path.join(dist, file));
  const found = createHash('sha256').update(bytes).digest('hex');
  if (found !== SHA256[file]) throw new Error(`${file} of webtty 2.3.2 has sha256 ${found}`);
  return bytes;
}

/** The engine's class out of the page script. */
function ghosttyClass(script: string): GhosttyClass {
  const name = script.match(CLASS)?.[1];
  if (!name || !START.test(script)) throw new Error('no Ghostty in the script of webtty 2');
  // A function has no import.meta, which only the default path of the wasm is made from
  const body = script.replaceAll('import.meta.url', '"file:///"').replace(START, `return ${name};`);
  return new Function(body)();
}

/** A Ghostty on a fresh instance of its wasm. */
export async function loadGhostty(dist = WEBTTY_2_DIST): Promise<TerminalEngine> {
  const wasm = published(dist, WASM).toString('base64');
  const Ghostty = ghosttyClass(published(dist, SCRIPT).toString('utf8'));
  return Ghostty.load(`data:application/wasm;base64,${wasm}`);
}

/**
 * Writes webtty 2's page into `folder`, for a server to serve under `/dist/`. Its script then
 * asks for the wasm there too, since this version's server has no route of its own for it.
 */
export function writeWebtty2Page(folder: string, dist = WEBTTY_2_DIST): void {
  for (const file of ['client.html', 'client.css']) {
    fs.copyFileSync(path.join(dist, file), path.join(folder, file));
  }
  fs.writeFileSync(path.join(folder, WASM), published(dist, WASM));
  const script = published(dist, SCRIPT).toString('utf8');
  fs.writeFileSync(path.join(folder, SCRIPT), script.replaceAll(`"/${WASM}"`, `"/dist/${WASM}"`));
}
