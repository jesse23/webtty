// Runs the cases on both engines and returns the ones whose answers differ (util, ADR 079).

import type { GhosttyTerminal } from '../../src/client/vendor/ghostty-web';
import type { MakePair } from './engines';

/** One question: the bytes the terminals get, and what is then read from each. */
export interface Case {
  name: string;
  input: string;
  ask: (term: GhosttyTerminal) => unknown;
  size?: [cols: number, rows: number];
}

/** A case the engines answer differently, with both answers as JSON. */
export interface Difference {
  name: string;
  ghostty: string;
  blood: string;
}

/** An answer as text, with bytes readable and keys in a fixed order. */
export function show(answer: unknown): string {
  if (answer instanceof Uint8Array) return JSON.stringify(new TextDecoder('latin1').decode(answer));
  const sorted = (_: string, value: unknown) =>
    value && typeof value === 'object' && !Array.isArray(value)
      ? Object.fromEntries(Object.entries(value).sort(([a], [b]) => (a < b ? -1 : 1)))
      : value;
  return JSON.stringify(answer, sorted) ?? 'undefined';
}

export function differences(cases: readonly Case[], make: MakePair): Difference[] {
  const found: Difference[] = [];
  for (const { name, input, ask, size = [40, 10] } of cases) {
    const [ghostty, blood] = make(size[0], size[1]).map((term) => {
      term.write(input);
      const answer = show(ask(term));
      term.free();
      return answer;
    });
    if (ghostty !== blood) found.push({ name, ghostty, blood });
  }
  return found;
}
