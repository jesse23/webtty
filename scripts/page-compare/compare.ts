// The page of this working tree beside the page of an earlier commit: the same steps in Chrome,
// and what is not the same after each (CLI entry, ADR 084). A difference that intended.json does
// not name ends it with 1, and so does one it names that is not there.
//
//   bun run test:page --base origin/next    with the commit at which this branch left `next`
//   ... --out <folder>                      where the pictures of what differs go
//   ... --show                              with Chrome windows to look on

import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { parseArgs } from 'node:util';
import { NATIVE } from '../../native/webtty/tests/servers';
import { STEPS } from '../vt-compare/browser-steps';
import { PLAIN_HOST } from '../vt-compare/chrome';
import { buildAt, buildHere, intendedAt, isForProgram, startOf } from './base-page';
import { type Intended, judge, newEntries } from './intended';
import INTENDED from './intended.json';
import { MORE_STEPS, PLAIN_HTTP_STEPS } from './more-steps';
import { comparePair, type Difference, type Round } from './page-pair';

/** Each list of steps in a session of its own, on a screen of each kind. */
const ROUNDS: readonly Round[] = [
  ...[STEPS, MORE_STEPS].flatMap((steps) => [1, 2].map((scale) => ({ steps, scale }))),
  { steps: PLAIN_HTTP_STEPS, scale: 1, host: PLAIN_HOST },
];
/** How many of them run at the same time, with two Chromes each. */
const LANES = 2;

const { values } = parseArgs({
  options: {
    base: { type: 'string' },
    out: { type: 'string', default: path.join(os.tmpdir(), 'webtty-page-compare') },
    show: { type: 'boolean', default: false },
  },
});

/** Runs all rounds and returns what differs, in the order of the rounds. */
async function compareAll(dists: readonly [string, string], folder: string): Promise<Difference[]> {
  const results: Difference[][] = [];
  let next = 0;
  const lane = async () => {
    while (next < ROUNDS.length) {
      const at = next++;
      results[at] = await comparePair(ROUNDS[at], dists, path.join(folder, `${at}`), values.show);
    }
  };
  // To the end of every lane, also if one fails: each closes the browsers that it started
  for (const end of await Promise.allSettled(Array.from({ length: LANES }, lane))) {
    if (end.status === 'rejected') throw end.reason;
  }
  return results.flat();
}

/** Says what differs and writes the pictures; true if the change names all of it. */
function report(differences: readonly Difference[], entries: readonly Intended[]): boolean {
  fs.rmSync(values.out, { recursive: true, force: true });
  for (const { step, scale, found, pictures } of differences) {
    console.log(`  ${step}, scale ${scale}: ${found.join('; ')}`);
    fs.mkdirSync(values.out, { recursive: true });
    for (const [i, side] of ['before', 'now'].entries()) {
      const file = `${step.replaceAll(/[^A-Za-z0-9]+/g, '-')}-${scale}-${side}.png`;
      fs.writeFileSync(path.join(values.out, file), Buffer.from(pictures[i], 'base64'));
    }
  }
  const steps = new Set(ROUNDS.flatMap((round) => round.steps.map(([name]) => name)));
  const differ = [...new Set(differences.map(({ step }) => step))];
  console.log(`${steps.size - differ.length} of ${steps.size} steps the same`);
  if (differ.length) console.log(`pictures in ${values.out}`);
  const { unexpected, missing } = judge(differ, entries);
  if (unexpected.length) {
    const entry = { why: '', steps: unexpected };
    console.log(
      `\nNobody said that these differ: ${unexpected.join(', ')}\nIf they should, say why in scripts/page-compare/intended.json:\n${JSON.stringify(entry, null, 2)}`,
    );
  }
  if (missing.length) {
    console.log(`\nThese are the same, though intended.json says no: ${missing.join(', ')}`);
  }
  return !unexpected.length && !missing.length;
}

async function main(base: string): Promise<boolean> {
  if (!fs.existsSync(NATIVE)) {
    throw new Error(`no ${NATIVE}: \`bun run get:native\` or \`bun run build:native\` first`);
  }
  const commit = await startOf(base);
  if (!(await isForProgram(commit))) {
    console.log(`${commit} has the page of version 2, which is another: nothing to compare`);
    return true;
  }
  const folder = fs.mkdtempSync(path.join(os.tmpdir(), 'page-compare-'));
  try {
    const dists = await Promise.all([buildAt(commit, path.join(folder, 'base')), buildHere()]);
    console.log(`the page of ${commit.slice(0, 7)} and the page now, in Chrome:`);
    const differences = await compareAll(dists, folder);
    return report(differences, newEntries(INTENDED as Intended[], await intendedAt(commit)));
  } finally {
    fs.rmSync(folder, { recursive: true, force: true, maxRetries: 5, retryDelay: 200 });
  }
}

if (!values.base) throw new Error('--base names the commit to compare with');
const start = performance.now();
const ok = await main(values.base);
console.log(`\n${ok ? 'PASS' : 'FAIL'} in ${Math.round((performance.now() - start) / 1000)} s`);
process.exitCode = ok ? 0 : 1;
