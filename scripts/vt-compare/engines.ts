// Blood on the committed wasm, and the Ghostty of webtty 2, for the comparisons of this
// folder (service, ADR 079, ADR 081).

import path from 'node:path';
import { pathToFileURL } from 'node:url';
import { Blood } from '../../src/client/engine/blood/blood';
import type { EngineTerminal } from '../../src/client/terminal';
import { loadGhostty } from '../../src/client/test-support/ghostty';

/** Where the page's wasm is in the repository. */
export const BLOOD_WASM = path.resolve(
  import.meta.dir,
  '../../src/client/vendor/blood-vt/blood-vt.wasm',
);

/** What every compared terminal is made with. */
export const CONFIG = {
  scrollbackLines: 5000,
  fgColor: 0xcccccc,
  bgColor: 0,
  colorScheme: 'dark' as const,
};

/** Makes a terminal of each engine, Ghostty's first. `pull` is `resizePullScrollback`. */
export type MakePair = (
  cols: number,
  rows: number,
  pull?: boolean,
) => [EngineTerminal, EngineTerminal];

export async function enginePair(bloodWasm = BLOOD_WASM): Promise<MakePair> {
  const [ghostty, blood] = await Promise.all([
    loadGhostty(),
    Blood.load(pathToFileURL(bloodWasm).href),
  ]);
  return (cols, rows, resizePullScrollback = true) => {
    const config = { ...CONFIG, resizePullScrollback };
    const pair: [EngineTerminal, EngineTerminal] = [
      ghostty.createTerminal(cols, rows, config),
      blood.createTerminal(cols, rows, config),
    ];
    for (const term of pair) {
      term.setCellPixelSize(8, 16);
      term.readResponse();
    }
    return pair;
  };
}

/** Everything a terminal holds as text, its scrollback first, without blank ends. */
export function allText(term: EngineTerminal): string {
  const history = term.getScrollbackLength();
  const row = (y: number) =>
    Array.from({ length: term.cols }, (_, x) => term.rowAt(y)?.grapheme(x) ?? ' ')
      .join('')
      .trimEnd();
  return Array.from({ length: history + term.rows }, (_, y) => row(y))
    .join('\n')
    .trimEnd();
}
