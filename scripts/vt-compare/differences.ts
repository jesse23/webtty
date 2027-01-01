// Runs the cases on both engines and returns the ones that differ (util, ADR 079).

import { createHash } from 'node:crypto';
import type { GhosttyTerminal } from '../../src/client/vendor/ghostty-web';
import type { MakePair } from './engines';
import { fullState, type Mismatch, mismatches, type State, screenState } from './state';

/** Output, or a new size. */
export type Step = string | Uint8Array | readonly [cols: number, rows: number];

/**
 * One comparison: what the terminals go through, and what is then read from each. Without
 * `ask` it is a scenario: everything a terminal holds is compared, after each step.
 */
export interface Case {
  name: string;
  input: string | readonly Step[];
  ask?: (term: GhosttyTerminal) => unknown;
  size?: readonly [cols: number, rows: number];
  /** `resizePullScrollback`; true if it is left out. */
  pull?: boolean;
}

/** The cases, and each again with `resizePullScrollback: false`. */
export const bothWays = (cases: readonly Case[]): Case[] =>
  cases.flatMap((one) => [
    one,
    { ...one, name: `${one.name}, the scrollback not pulled`, pull: false },
  ]);

/** A case the engines answer differently, with both answers, or the first place that differs. */
export interface Difference {
  name: string;
  /** Where in a scenario: the step and the part of the terminal. */
  where?: string;
  ghostty: string;
  blood: string;
  /** Stands for all that differs, in every step and line, and not only for what is shown. */
  print: string;
  /** The shortest input of a random run that shows it. */
  input?: readonly Step[];
}

const DEFAULT_SIZE = [40, 10] as const;

/** An answer as text, with bytes readable and keys in a fixed order. */
export function show(answer: unknown): string {
  if (answer instanceof Uint8Array) return JSON.stringify(new TextDecoder('latin1').decode(answer));
  const sorted = (_: string, value: unknown) =>
    value && typeof value === 'object' && !Array.isArray(value)
      ? Object.fromEntries(Object.entries(value).sort(([a], [b]) => (a < b ? -1 : 1)))
      : value;
  return JSON.stringify(answer, sorted) ?? 'undefined';
}

function take(term: GhosttyTerminal, step: Step): void {
  if (typeof step === 'string' || step instanceof Uint8Array) term.write(step);
  else term.resize(...step);
}

/** What a step made the terminal say: its answers, title, bell, clipboard and notifications. */
function said(term: GhosttyTerminal): State {
  return { answers: [show(term.readResponse())], effects: [show(term.readEffects())] };
}

/** How a scenario is compared. */
export interface Options {
  /** Compare only the screen and the cursor until the last step. */
  quick?: boolean;
  /** Parts to leave out. */
  ignore?: readonly string[];
  pull?: boolean;
}

/** A line that differs, with the step after which it does. */
export type Place = Mismatch & { step: number };

/** A short name for everything in `all`, which is another one when anything in it is. */
export const printOf = (all: unknown): string =>
  createHash('sha256').update(JSON.stringify(all)).digest('hex').slice(0, 12);

/** Every line in which the engines differ, step by step; with `first` only of the first step. */
export function compareSteps(
  make: MakePair,
  steps: readonly Step[],
  size: readonly [cols: number, rows: number],
  { quick = false, ignore = [], pull, first = false }: Options & { first?: boolean } = {},
): Place[] {
  const pair = make(...size, pull);
  const all: Place[] = [];
  try {
    for (let step = 0; step < steps.length; step++) {
      const whole = !quick || step === steps.length - 1;
      const [ghostty, blood] = pair.map((term): State => {
        take(term, steps[step]);
        return { ...(whole ? fullState(term) : screenState(term)), ...said(term) };
      });
      for (const mismatch of mismatches(ghostty, blood)) {
        if (!ignore.includes(mismatch.part)) all.push({ ...mismatch, step });
      }
      if (first && all.length) break;
    }
    return all;
  } finally {
    for (const term of pair) term.free();
  }
}

/** A mismatch with its place in words. */
export function placed(first: Place) {
  const { step, part, line, ghostty, blood } = first;
  return { where: `step ${step + 1}, ${part}, line ${line + 1}`, ghostty, blood };
}

export function differences(cases: readonly Case[], make: MakePair): Difference[] {
  const found: Difference[] = [];
  for (const { name, input, ask, size = DEFAULT_SIZE, pull } of cases) {
    const steps = typeof input === 'string' ? [input] : input;
    if (!ask) {
      const all = compareSteps(make, steps, size, { pull });
      if (all.length) found.push({ name, ...placed(all[0]), print: printOf(all) });
      continue;
    }
    const [ghostty, blood] = make(...size, pull).map((term) => {
      for (const step of steps) take(term, step);
      const answer = show(ask(term));
      term.free();
      return answer;
    });
    if (ghostty === blood) continue;
    found.push({ name, ghostty, blood, print: printOf([ghostty, blood]) });
  }
  return found;
}
