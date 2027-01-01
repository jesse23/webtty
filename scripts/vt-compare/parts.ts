// The parts of the comparison, which run side by side, and what their results mean against
// the list of known differences (util, ADR 079).

import { CASES } from './cases';
import {
  type Case,
  compareSteps,
  type Difference,
  differences,
  type Place,
  placed,
  printOf,
  type Step,
} from './differences';
import type { MakePair } from './engines';
import { HOSTILE } from './hostile';
import type { KnownGroup } from './known';
import { PROFILES, type Profile, randomSteps, START, shrink } from './random';
import { SCENARIOS } from './scenarios';

export type RandomKind = keyof typeof PROFILES;

/** One part: a list of cases, or the random runs with the seeds `from` up to `from + runs`. */
export type Part =
  { list: keyof typeof LISTS } | { random: RandomKind; from: number; runs: number };

export interface PartResult {
  /** The names of all that was compared. */
  ran: string[];
  found: Difference[];
}

export const LISTS = {
  questions: CASES,
  scenarios: SCENARIOS,
  hostile: HOSTILE,
} satisfies Record<string, Case[]>;

/** Differences of one random part that are cut to their shortest input; the rest only count. */
const MOST_SHRUNK = 20;

export const runName = (kind: RandomKind, seed: number) => `random ${kind} ${seed}`;

/** Runs a part. What is `accepted` is not cut to its shortest input. */
export function runPart(
  part: Part,
  make: MakePair,
  accepted: (name: string, print: string) => boolean = () => false,
): PartResult {
  if ('list' in part) {
    const cases = LISTS[part.list];
    return { ran: cases.map(({ name }) => name), found: differences(cases, make) };
  }
  const profile: Profile = PROFILES[part.random];
  const options = { quick: true, ignore: profile.ignore, pull: profile.pull };
  const first = (steps: readonly Step[]): Place | undefined =>
    compareSteps(make, steps, START, { ...options, first: true })[0];
  let shrunk = 0;
  const result: PartResult = { ran: [], found: [] };
  for (let seed = part.from; seed < part.from + part.runs; seed++) {
    const name = runName(part.random, seed);
    result.ran.push(name);
    const steps = randomSteps(profile, seed);
    const all = compareSteps(make, steps, START, options);
    if (!all.length) continue;
    const print = printOf(all);
    if (accepted(name, print) || ++shrunk > MOST_SHRUNK) {
      result.found.push({ name, print, ...placed(all[0]), input: steps });
      continue;
    }
    const input = shrink(steps, (less) => first(less)?.part === all[0].part);
    result.found.push({ name, print, ...placed(first(input) ?? all[0]), input });
  }
  return result;
}

/** `total` random runs of each kind from seed `from`, in parts of at most `most`. */
export function randomParts(totals: Partial<Record<RandomKind, number>>, most: number, from = 1) {
  return Object.entries(totals).flatMap(([kind, total]) =>
    Array.from({ length: Math.ceil(total / most) }, (_, i): Part => {
      const runs = Math.min(most, total - i * most);
      return { random: kind as RandomKind, from: from + i * most, runs };
    }),
  );
}

/** The print of every listed difference (known-prints.json), by its name. */
export type Prints = Readonly<Record<string, string>>;

/** What the results mean: new differences, listed ones that are gone, and listed ones. */
export interface Verdict {
  fresh: Difference[];
  /** Listed, but what differs is not what it was. */
  changed: Difference[];
  gone: string[];
  known: Map<KnownGroup, string[]>;
}

/** Holds the results against the list. What did not run is neither new nor gone. */
export function judge(
  results: readonly PartResult[],
  list: readonly KnownGroup[],
  prints: Prints,
): Verdict {
  const ran = new Set(results.flatMap((result) => result.ran));
  const found = new Map(
    results.flatMap((result) => result.found.map((difference) => [difference.name, difference])),
  );
  const listed = new Set(list.flatMap((group) => group.names));
  return {
    fresh: [...found.values()].filter(({ name }) => !listed.has(name)),
    changed: [...found.values()].filter(
      ({ name, print }) => listed.has(name) && prints[name] !== print,
    ),
    gone: [...listed].filter((name) => ran.has(name) && !found.has(name)),
    known: new Map(
      list.map((group) => [group, group.names.filter((name) => found.has(name))] as const),
    ),
  };
}
