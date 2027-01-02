// The SPEC's file size limits: which limit applies to which file, and the check
// (constants + util, ADR 059).

import {
  BLOOD_ROOT,
  ENGINE_ROOT,
  isTestFile,
  lineCount,
  type SourceFile,
  TERMINAL_ROOT,
  type Violation,
} from './source-file';

/** The limit on one file, in lines, and which limit it is. */
export interface SizeLimit {
  max: number;
  reason: string;
}

/** Source (aim 200). */
export const SOURCE_LIMIT = 300;
/** Test files (aim 600). */
export const TEST_LIMIT = 800;

/**
 * Files with limits of their own: the browser entry, which only starts the composition
 * root (ADR 060), the terminal, which has one method for each thing the page asks of it
 * (ADR 061), and the interface of the engine, which is types only (ADR 079).
 */
export const OWN_LIMITS: Record<string, number> = {
  'src/client/index.ts': 20,
  [`${TERMINAL_ROOT}terminal.ts`]: 600,
  [`${ENGINE_ROOT}engine-types.ts`]: 400,
  // Until they are split
  [`${TERMINAL_ROOT}render/renderer.ts`]: 400,
  [`${TERMINAL_ROOT}render/cell-painter.ts`]: 310,
  [`${BLOOD_ROOT}blood-terminal.ts`]: 310,
};

/** The limit that applies to `file`. */
export function limitFor(file: string): SizeLimit {
  if (isTestFile(file)) return { max: TEST_LIMIT, reason: 'test file' };
  if (file in OWN_LIMITS) return { max: OWN_LIMITS[file], reason: 'its own limit, in the SPEC' };
  return { max: SOURCE_LIMIT, reason: 'source' };
}

/** Every file over its limit, keyed `size <file>`, with its line count for the ratchet. */
export function checkSizes(files: readonly SourceFile[]): Violation[] {
  const violations: Violation[] = [];
  for (const file of files) {
    const lines = lineCount(file.text);
    const limit = limitFor(file.path);
    if (lines <= limit.max) continue;
    violations.push({
      rule: 'size',
      file: file.path,
      key: `size ${file.path}`,
      message: `${file.path} has ${lines} lines, over its limit of ${limit.max} (${limit.reason})`,
      lines,
    });
  }
  return violations;
}
