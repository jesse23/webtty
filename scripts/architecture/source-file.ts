// The files the architecture checker reads, the findings it reports and the path
// predicates every rule shares (types + util, ADR 059).

import path from 'node:path';

/** One `.ts` source file under `src/` or `scripts/`, by repo-relative POSIX path. */
export interface SourceFile {
  path: string;
  text: string;
}

/** The rules the checker enforces; a violation's `rule` and the allowlist keys use these ids. */
export type RuleId =
  | 'size'
  | 'test-import'
  | 'client-node'
  | 'client-outside'
  | 'vendor-outside'
  | 'vendor-deep'
  | 'feature-feature'
  | 'below-feature'
  | 'facade-import'
  | 'cycle'
  | 'kebab-case'
  | 'banned-name'
  | 'index-file'
  | 'test-support-name'
  | 'duplicate-basename'
  | 'stale-allowlist';

/**
 * One broken rule. `key` is how the ratchet allowlist names it; `lines` is set for
 * size violations so the ratchet can tell a shrinking file from a growing one.
 */
export interface Violation {
  rule: RuleId;
  file: string;
  key: string;
  message: string;
  lines?: number;
}

/** The terminal, which came from ghostty-web, with its own size limits. */
export const VENDOR_ROOT = 'src/client/terminal/';
/** The interface between the terminal and its engine, which imports neither (ADR 079). */
export const ENGINE_ROOT = 'src/client/engine/';
/** The engine, which imports nothing of the terminal (ADR 079). */
export const BLOOD_ROOT = 'src/client/engine/blood/';
/** What every part uses to clean up, to tell of an event and to read the time; it imports nothing. */
export const LIFECYCLE_ROOT = 'src/client/lifecycle/';
/** The public ways into the terminal and the engine, the only paths of them app code may import. */
export const VENDOR_ENTRIES: readonly string[] = [
  `${VENDOR_ROOT}index.ts`,
  `${BLOOD_ROOT}blood.ts`,
];

/** The layers the import rules talk about; `other` is what is in none of them. */
export type Layer = 'vendor' | 'client' | 'scripts' | 'other';

const LAYER_PREFIXES: [string, Layer][] = [
  [VENDOR_ROOT, 'vendor'],
  // With the engine itself below it
  [ENGINE_ROOT, 'vendor'],
  [LIFECYCLE_ROOT, 'vendor'],
  ['src/client/', 'client'],
  ['scripts/', 'scripts'],
];

/** Which layer a file (or an unresolved import target) belongs to. */
export function layerOf(file: string): Layer {
  for (const [prefix, layer] of LAYER_PREFIXES) {
    if (file.startsWith(prefix) || `${file}/` === prefix) return layer;
  }
  return 'other';
}

/** A test file, by its `*.test.ts` name. */
export function isTestFile(file: string): boolean {
  return file.endsWith('.test.ts');
}

/** A shared test helper: under a `test-support/` folder. */
export function isTestSupport(file: string): boolean {
  return /(^|\/)test-support\//.test(file);
}

/** Test code: tests and their helpers. The import rules skip it (SPEC "Layers and dependency rules"). */
export function isTestCode(file: string): boolean {
  return isTestFile(file) || isTestSupport(file);
}

/** The file name without `.ts` and without a `.test` suffix: `ack.test.ts` → `ack`. */
export function stemOf(file: string): string {
  return path.posix
    .basename(file)
    .replace(/\.ts$/, '')
    .replace(/\.test$/, '');
}

/** Lines as `wc -l` counts them: a final newline does not start another line. */
export function lineCount(text: string): number {
  if (text === '') return 0;
  const lines = text.split('\n').length;
  return text.endsWith('\n') ? lines - 1 : lines;
}
