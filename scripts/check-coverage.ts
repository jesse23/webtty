#!/usr/bin/env bun
// Enforces the coverage targets of harness/specs/architecture.md over bun's lcov report
// (entry, ADR 064). Bun's coverageThreshold counts test support too (bunfig.toml), so this
// script reads coverage/lcov.info, written by `bun test --coverage
// --coverage-reporter=lcov`, and checks the page's own code and the listed pure modules.

import fs from 'node:fs';
import path from 'node:path';
import { isTestCode } from './architecture/source-file';

/** One source file's counts from an lcov record. */
export interface FileCoverage {
  file: string;
  linesFound: number;
  linesHit: number;
  functionsFound: number;
  functionsHit: number;
}

/** The share of the page's lines and functions the tests must run (ADR 064). */
export const TARGET = { lines: 0.95, functions: 0.9 };

/** Pure modules: table-driven tests run every line, and a test must load each one. */
export const PURE_MODULES: readonly string[] = [
  'src/client/app/terminal-config.ts',
  'src/client/app/terminal-theme.ts',
  'src/client/connection/close-policy.ts',
  'src/client/connection/status-line.ts',
  'src/client/features/compose/composer-geometry.ts',
  'src/client/features/find/find-format.ts',
  'src/client/features/find/find-keys.ts',
  'src/client/features/keyboard/font-zoom.ts',
  'src/client/features/keyboard/key-bindings.ts',
  'src/client/features/keyboard/screen-clear.ts',
  'src/client/features/kitty/graphics/placeholder-geometry.ts',
  'src/client/features/kitty/graphics/placement-geometry.ts',
  'src/client/features/kitty/protocol/apc-command.ts',
  'src/client/features/kitty/protocol/apc-splitter.ts',
  'src/client/features/kitty/protocol/cell-geometry.ts',
  'src/client/features/kitty/protocol/chunk-assembler.ts',
  'src/client/features/kitty/protocol/control-scanner.ts',
  'src/client/features/kitty/protocol/feature-query.ts',
  'src/client/features/kitty/protocol/kitty-reply.ts',
  'src/client/features/kitty/protocol/placeholder-runs.ts',
  'src/client/features/kitty/protocol/png-size.ts',
  'src/client/features/kitty/protocol/rowcolumn-diacritics.ts',
  'src/client/features/paste/non-text-paste.ts',
  'src/client/features/scroll/scroll-split.ts',
  'src/client/layout/edge-rects.ts',
  'src/client/layout/fit-insets.ts',
  'src/client/terminal/terminal-geometry.ts',
  'src/client/engine/blood/key-protocol-reply.ts',
  'src/client/engine/blood/text-mime.ts',
  'src/client/terminal/input/key-encoding.ts',
  'src/client/terminal/render/app-colors.ts',
  'src/client/terminal/cell-range.ts',
  'src/client/terminal/render/row-band.ts',
  'src/client/terminal/render/scrollbar-geometry.ts',
  'src/client/terminal/selection/selection-coords.ts',
];

/**
 * Source files no test loads, so bun writes no lcov record for them: type-only modules
 * (nothing runs) and the thin entry (it only calls the tested root). Any other source
 * file missing from the report fails, so a new untested module cannot hide.
 */
export const NOT_LOADED: readonly string[] = [
  'src/client/app/client-context.ts',
  'src/client/index.ts',
  'src/client/terminal/terminal-context.ts',
  'src/client/engine/engine-types.ts',
  'src/client/terminal/terminal-options.ts',
  'src/client/terminal/render/renderable.ts',
];

const ZERO = { linesFound: 0, linesHit: 0, functionsFound: 0, functionsHit: 0 };

/** The lcov tags this check reads, by the field each one fills. */
const COUNTERS = { LF: 'linesFound', LH: 'linesHit', FNF: 'functionsFound', FNH: 'functionsHit' };

/** The records of an lcov report, with paths made relative to `root` and `/`-separated. */
export function parseLcov(text: string, root: string): FileCoverage[] {
  const out: FileCoverage[] = [];
  let current: FileCoverage | undefined;
  for (const raw of text.split('\n')) {
    const line = raw.trim();
    const colon = line.indexOf(':');
    const tag = colon < 0 ? line : line.slice(0, colon);
    const value = line.slice(colon + 1);
    if (tag === 'SF') {
      const file = path.isAbsolute(value) ? path.relative(root, value) : value;
      current = { file: file.split(path.sep).join('/'), ...ZERO };
    } else if (current && tag in COUNTERS) {
      current[COUNTERS[tag as keyof typeof COUNTERS] as keyof typeof ZERO] = Number(value);
    } else if (current && tag === 'end_of_record') {
      out.push(current);
      current = undefined;
    }
  }
  return out;
}

/** Whether a file counts toward the target: the source of the page, not its tests and not scripts. */
export function isCounted(file: string): boolean {
  return file.startsWith('src/') && !isTestCode(file);
}

/** A share of `found` that was hit; nothing to hit counts as all of it. */
export function ratio(hit: number, found: number): number {
  return found === 0 ? 1 : hit / found;
}

/** The summed counts of the files that count. */
export function totalsOf(files: readonly FileCoverage[]): Omit<FileCoverage, 'file'> {
  const totals = { ...ZERO };
  for (const file of files) {
    if (!isCounted(file.file)) continue;
    totals.linesFound += file.linesFound;
    totals.linesHit += file.linesHit;
    totals.functionsFound += file.functionsFound;
    totals.functionsHit += file.functionsHit;
  }
  return totals;
}

const percent = (share: number): string => `${(share * 100).toFixed(2)}%`;

/** The report line: lines and functions against the target. */
export function formatTotals(totals: Omit<FileCoverage, 'file'>): string {
  const lines = percent(ratio(totals.linesHit, totals.linesFound));
  const functions = percent(ratio(totals.functionsHit, totals.functionsFound));
  return `lines ${lines} (≥ ${percent(TARGET.lines)}), functions ${functions} (≥ ${percent(TARGET.functions)})`;
}

/**
 * Every target the report misses: the page under its shares, a pure module not at 100%,
 * or one of `sources` (the tree's source files) with no record and not in NOT_LOADED.
 */
export function coverageFailures(
  files: readonly FileCoverage[],
  sources: readonly string[] = [],
): string[] {
  const failures: string[] = [];
  const totals = totalsOf(files);
  const lines = ratio(totals.linesHit, totals.linesFound);
  const functions = ratio(totals.functionsHit, totals.functionsFound);
  if (lines < TARGET.lines) failures.push(`lines ${percent(lines)} < ${percent(TARGET.lines)}`);
  if (functions < TARGET.functions) {
    failures.push(`functions ${percent(functions)} < ${percent(TARGET.functions)}`);
  }
  const byFile = new Map(files.map((file) => [file.file, file]));
  for (const pure of PURE_MODULES) {
    const file = byFile.get(pure);
    if (!file) failures.push(`${pure}: pure module not loaded by any test`);
    else if (file.linesHit < file.linesFound) {
      failures.push(`${pure}: pure module at ${file.linesHit}/${file.linesFound} lines, not 100%`);
    }
  }
  for (const source of sources) {
    if (!byFile.has(source) && !NOT_LOADED.includes(source)) {
      failures.push(`${source}: not loaded by any test (add a test, or list it in NOT_LOADED)`);
    }
  }
  return failures;
}

/** The source files under `root`/src that count, repo-relative and sorted. */
export function sourceFiles(root: string): string[] {
  const src = path.join(root, 'src');
  if (!fs.existsSync(src)) return [];
  return fs
    .readdirSync(src, { recursive: true, encoding: 'utf8' })
    .map((entry) => `src/${entry.split(path.sep).join('/')}`)
    .filter((file) => file.endsWith('.ts') && !file.endsWith('.d.ts'))
    .filter(isCounted)
    .sort();
}

/** Reads the lcov report under `root`, prints the shares and failures, returns the exit code. */
export function runCoverageCheck(
  root: string,
  print: (line: string) => void = console.log,
): number {
  const report = path.join(root, 'coverage', 'lcov.info');
  if (!fs.existsSync(report)) {
    print(`${report} not found; run bun test --coverage --coverage-reporter=lcov first`);
    return 1;
  }
  const files = parseLcov(fs.readFileSync(report, 'utf8'), root);
  print(formatTotals(totalsOf(files)));
  const failures = coverageFailures(files, sourceFiles(root));
  for (const failure of failures) print(`coverage: ${failure}`);
  print(
    failures.length === 0
      ? `coverage targets met (${PURE_MODULES.length} pure modules at 100% lines)`
      : `${failures.length} coverage target(s) missed; see harness/specs/architecture.md "Testing"`,
  );
  return failures.length === 0 ? 0 : 1;
}

if (import.meta.main) {
  process.exit(runCoverageCheck(path.join(import.meta.dir, '..')));
}
