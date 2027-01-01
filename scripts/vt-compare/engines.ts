// The two vendored engines on the committed wasm files, each terminal on an instance of its
// own, for the comparisons of this folder (service, ADR 079).

import path from 'node:path';
import { loadBlood } from '../../src/client/vendor/blood/load-blood';
import { Ghostty, type GhosttyTerminal } from '../../src/client/vendor/ghostty-web';

const VENDOR = path.resolve(import.meta.dir, '../../src/client/vendor');

/** Where the page's wasm files are in the repository. */
export const WASM = {
  ghostty: path.join(VENDOR, 'ghostty-vt/ghostty-vt-small.wasm'),
  blood: path.join(VENDOR, 'blood/blood-vt.wasm'),
};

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
) => [GhosttyTerminal, GhosttyTerminal];

export async function enginePair(bloodWasm = WASM.blood): Promise<MakePair> {
  const [ghostty, blood] = await Promise.all([Ghostty.load(WASM.ghostty), loadBlood(bloodWasm)]);
  return (cols, rows, resizePullScrollback = true) => {
    const config = { ...CONFIG, resizePullScrollback };
    const pair: [GhosttyTerminal, GhosttyTerminal] = [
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
export function allText(term: GhosttyTerminal): string {
  const history = term.getScrollbackLength();
  const row = (y: number) =>
    Array.from({ length: term.cols }, (_, x) =>
      y < history ? term.getScrollbackGraphemeString(y, x) : term.getGraphemeString(y - history, x),
    )
      .join('')
      .trimEnd();
  return Array.from({ length: history + term.rows }, (_, y) => row(y))
    .join('\n')
    .trimEnd();
}
