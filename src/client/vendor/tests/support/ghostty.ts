// The Ghostty engine of webtty 2 (test support, ADR 081), which the tests and the comparison
// hold Blood to. It is no part of this version: it comes from the published package
// webtty@2.3.2, a dev dependency under the name `webtty-2`, pinned in bun.lock. Its page
// script holds the whole engine, and runs here without its last statement, which starts the page.

import { createHash } from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import type { EngineCell } from '../../engine/cell-types';
import type {
  EngineTerminal,
  EngineTerminalConfig,
  TerminalEngine,
} from '../../engine/engine-types';
import type { KeyEventFields } from '../../engine/key-types';
import { GHOSTTY_KEYS, type GhosttyKeyEncoder } from './ghostty-keys';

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

/** Its terminal reads the rows of the screen and of the scrollback with members of their own. */
interface GhosttyTerminal extends Omit<EngineTerminal, 'rowAt' | 'linkAt'> {
  getLine(y: number): EngineCell[] | null;
  getGraphemeString(y: number, col: number): string;
  getHyperlinkUri(y: number, col: number): string | null;
  getScrollbackLine(row: number): EngineCell[] | null;
  getScrollbackGraphemeString(row: number, col: number): string;
  getScrollbackHyperlinkUri(row: number, col: number): string | null;
}

/** What webtty 2 calls `Ghostty`. */
interface GhosttyClass {
  load(wasmUrl: string): Promise<{
    createTerminal(cols?: number, rows?: number, config?: EngineTerminalConfig): GhosttyTerminal;
    createKeyEncoder(): GhosttyKeyEncoder;
  }>;
}

/** Its terminal with the two members that take a row of either. */
function withRows(term: GhosttyTerminal): EngineTerminal {
  const onScreen = (row: number) => row - term.getScrollbackLength();
  return Object.assign(term, {
    rowAt: (row: number) => {
      const y = onScreen(row);
      const cells = y < 0 ? term.getScrollbackLine(row) : term.getLine(y);
      const grapheme = (col: number) =>
        y < 0 ? term.getScrollbackGraphemeString(row, col) : term.getGraphemeString(y, col);
      return cells && { cells, grapheme };
    },
    linkAt: (row: number, col: number) => {
      const y = onScreen(row);
      return y < 0 ? term.getScrollbackHyperlinkUri(row, col) : term.getHyperlinkUri(y, col);
    },
  });
}

/** A key press through its encoder, with the text webtty 2 gave it: the lowercase base character. */
function encodeKey(encoder: GhosttyKeyEncoder, event: KeyEventFields, cursorKeys: boolean) {
  const key = GHOSTTY_KEYS.get(event.code);
  if (key === undefined) return null;
  const isAscii = event.key.length === 1 && event.key.charCodeAt(0) < 128;
  const mods =
    (event.shiftKey ? 1 : 0) |
    (event.ctrlKey ? 2 : 0) |
    (event.altKey ? 4 : 0) |
    (event.metaKey ? 8 : 0);
  encoder.setOption(0, cursorKeys);
  const utf8 = isAscii ? event.key.toLowerCase() : undefined;
  return new TextDecoder().decode(encoder.encode({ action: 1, key, mods, utf8 }));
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
  const ghostty = await Ghostty.load(`data:application/wasm;base64,${wasm}`);
  const encoder = ghostty.createKeyEncoder();
  return {
    createTerminal: (cols, rows, config) => withRows(ghostty.createTerminal(cols, rows, config)),
    encodeKey: (event, cursorKeys) => encodeKey(encoder, event, cursorKeys),
  };
}
