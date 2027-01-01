// What the comparison prints (util, ADR 079).

import type { Difference } from './differences';
import type { PartResult, Verdict } from './parts';

const MOST_PRINTED = 10;
const short = (text: string, length = 300) =>
  text.length > length ? `${text.slice(0, length)}…` : text;

function describeOne({ name, where, ghostty, blood, input }: Difference): string {
  const lines = [`  ${name}${where ? ` (${where})` : ''}`];
  lines.push(`    ghostty ${short(ghostty)}`, `    blood   ${short(blood)}`);
  if (input) lines.push(`    shortest input ${short(JSON.stringify(input), 1000)}`);
  return lines.join('\n');
}

/** Prints the results, the new differences last; true when there is nothing new. */
export function report(
  results: readonly PartResult[],
  { fresh, changed, gone, known }: Verdict,
  print: (line: string) => void = console.log,
): boolean {
  const ran = results.reduce((sum, result) => sum + result.ran.length, 0);
  const found = results.reduce((sum, result) => sum + result.found.length, 0);
  const show = (differences: readonly Difference[]) => {
    for (const difference of differences.slice(0, MOST_PRINTED)) print(describeOne(difference));
    if (differences.length > MOST_PRINTED) {
      print(`  and ${differences.length - MOST_PRINTED} more`);
    }
  };
  const seen = [...known].filter(([, names]) => names.length);
  print(
    `compared ${ran}: ${ran - found} the same, ${found - fresh.length} known, ${fresh.length} new`,
  );
  if (seen.length) print('\nknown differences');
  for (const [{ why }, names] of seen) print(`  ${String(names.length).padStart(3)}  ${why}`);
  if (gone.length) {
    print('\nlisted in known.ts, but the same now: take them out');
    for (const name of gone) print(`  ${name}`);
  }
  if (fresh.length) {
    print('\nNEW differences');
    show(fresh);
  }
  if (changed.length) {
    print('\nlisted in known.ts, but they differ in ANOTHER WAY now (--accept, if that is right)');
    show(changed);
  }
  return fresh.length === 0 && changed.length === 0 && gone.length === 0;
}
