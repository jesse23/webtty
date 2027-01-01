// The parts of the comparison, which run side by side, and what their results mean against
// the list of known differences (util, ADR 079).

import { CASES } from './cases';
import { type Case, type Difference, differences, firstDifference, placed } from './differences';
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

export function runPart(part: Part, make: MakePair): PartResult {
  if ('list' in part) {
    const cases = LISTS[part.list];
    return { ran: cases.map(({ name }) => name), found: differences(cases, make) };
  }
  const profile: Profile = PROFILES[part.random];
  const options = { quick: true, ignore: profile.ignore };
  const result: PartResult = { ran: [], found: [] };
  for (let seed = part.from; seed < part.from + part.runs; seed++) {
    const name = runName(part.random, seed);
    result.ran.push(name);
    const steps = randomSteps(profile, seed);
    const first = firstDifference(make, steps, START, options);
    if (!first) continue;
    if (result.found.length >= MOST_SHRUNK) {
      result.found.push({ name, ...placed(first), input: steps });
      continue;
    }
    const same = (less: typeof steps) =>
      firstDifference(make, less, START, options)?.part === first.part;
    const input = shrink(steps, (less) => same([...less]));
    const short = firstDifference(make, input, START, options) ?? first;
    result.found.push({ name, ...placed(short), input });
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

/** What the results mean: new differences, listed ones that are gone, and listed ones. */
export interface Verdict {
  fresh: Difference[];
  gone: string[];
  known: Map<KnownGroup, string[]>;
}

/** Holds the results against the list. What did not run is neither new nor gone. */
export function judge(results: readonly PartResult[], list: readonly KnownGroup[]): Verdict {
  const ran = new Set(results.flatMap((result) => result.ran));
  const found = new Map(
    results.flatMap((result) => result.found.map((difference) => [difference.name, difference])),
  );
  const listed = new Set(list.flatMap((group) => group.names));
  return {
    fresh: [...found.values()].filter(({ name }) => !listed.has(name)),
    gone: [...listed].filter((name) => ran.has(name) && !found.has(name)),
    known: new Map(
      list.map((group) => [group, group.names.filter((name) => found.has(name))] as const),
    ),
  };
}
