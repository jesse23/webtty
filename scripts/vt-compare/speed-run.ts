// The measurements of the speed comparison: output with a screen update in between, small
// writes as a full-screen program makes them, and the wasm memory (util, ADR 079).

import type { EngineTerminal } from '../../src/client/vendor/terminal';
import { viewportCells } from '../../src/client/vendor/tests/support/engine-rows';

/** From this size an input is output that streams; below it, a full-screen program. */
export const STREAM_BYTES = 1_000_000;
const STREAM_WRITE = 65536;
const SMALL_WRITE = 2000;

/** One engine build under its name; `make` is a new terminal on it. */
export interface Contender {
  name: string;
  make(): EngineTerminal;
}

export function median(values: readonly number[]): number {
  const sorted = [...values].sort((a, b) => a - b);
  return sorted[sorted.length >> 1] ?? Number.NaN;
}

/** Feeds `data` with a screen update after each `step` bytes; the milliseconds it took. */
export function feed(
  term: EngineTerminal,
  data: Uint8Array,
  step: number,
  now: () => number = () => performance.now(),
): number {
  const start = now();
  for (let at = 0; at < data.length; at += step) {
    term.write(data.subarray(at, at + step));
    term.update();
    viewportCells(term);
    term.clearDirty();
  }
  return now() - start;
}

/** MB/s for a stream, µs per write and update for a full-screen program. */
export interface Speed {
  unit: 'MB/s' | 'µs per update';
  medians: number[];
}

/**
 * The medians of `rounds` rounds, one for each contender. They take turns at going first, and
 * a round before the counted ones warms them up.
 */
export function compare(contenders: readonly Contender[], data: Uint8Array, rounds: number): Speed {
  const stream = data.length >= STREAM_BYTES;
  const step = stream ? STREAM_WRITE : SMALL_WRITE;
  const results: number[][] = contenders.map(() => []);
  for (let round = 0; round <= rounds; round++) {
    for (let k = 0; k < contenders.length; k++) {
      const at = (k + round) % contenders.length;
      const term = contenders[at].make();
      const ms = feed(term, data, step);
      term.free();
      if (round === 0) continue;
      results[at].push(
        stream ? data.length / 1e3 / ms : (ms * 1e3) / Math.ceil(data.length / step),
      );
    }
  }
  return { unit: stream ? 'MB/s' : 'µs per update', medians: results.map(median) };
}
