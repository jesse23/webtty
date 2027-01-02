import { describe, expect, test } from 'bun:test';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

// The terminal's licence trail (ADR 041, ADR 061): every source file names where it
// came from in its first line, PROVENANCE.md lists the webtty-original files exactly, and
// every file the "Moves and splits" table moved code to still exists.

const TERMINAL_DIR = path.dirname(fileURLToPath(import.meta.url));
/** The engine, webtty's own (ADR 079) but for one file, so PROVENANCE.md does not list it. */
const BLOOD_DIR = '../engine/blood/';
const PROVENANCE = fs.readFileSync(path.join(TERMINAL_DIR, 'PROVENANCE.md'), 'utf8');

const DERIVED =
  /^\/\/ Derived from coder\/ghostty-web lib\/[\w/.-]+\.ts( and lib\/[\w/.-]+\.ts)* \(MIT, see LICENSE and PROVENANCE\.md in terminal\/\)\.$/;
const ORIGINAL = /^\/\/ webtty \(ADR \d{3}(, ADR \d{3})*\), not from upstream\.$/;

/** Every source file of `dir`, as a path relative to terminal/. */
function sourceFiles(dir: string): string[] {
  return fs
    .readdirSync(path.join(TERMINAL_DIR, dir), { recursive: true, encoding: 'utf8' })
    .filter((file) => file.endsWith('.ts') && !file.endsWith('.test.ts'))
    .map((file) => path.posix.join(dir, file));
}

function firstLine(file: string): string {
  return fs.readFileSync(path.join(TERMINAL_DIR, file), 'utf8').split('\n', 1)[0] ?? '';
}

/** The `.ts` paths each bullet of one `## ` section names before its first ': '. */
function listedInSection(heading: string): string[] {
  const start = PROVENANCE.indexOf(`## ${heading}\n`);
  const end = PROVENANCE.indexOf('\n## ', start + 1);
  return PROVENANCE.slice(start, end)
    .split('\n')
    .filter((line) => line.startsWith('- '))
    .flatMap((line) => [...(line.split(': ')[0] ?? '').matchAll(/`([\w/.-]+\.ts)`/g)])
    .map((m) => m[1] ?? '');
}

const files = ['.', '../engine', '../lifecycle'].flatMap(sourceFiles);

describe('provenance', () => {
  test('finds the sources', () => {
    expect(files).toContain('terminal.ts');
    expect(files).toContain('render/cell-painter.ts');
    expect(files).toContain('../engine/engine-types.ts');
    expect(files).toContain('../lifecycle/event-emitter.ts');
  });

  test.each(files)('%s starts with its origin header', (file) => {
    const line = firstLine(file);
    expect(DERIVED.test(line) || ORIGINAL.test(line)).toBe(true);
  });

  test('of the engine only the reader of the wasm is from upstream', () => {
    const blood = files.filter((file) => file.startsWith(BLOOD_DIR));
    expect(blood.length).toBeGreaterThan(1);
    expect(blood.filter((file) => DERIVED.test(firstLine(file)))).toEqual([
      `${BLOOD_DIR}read-wasm.ts`,
    ]);
  });

  test('PROVENANCE.md lists exactly the webtty-original files', () => {
    const original = files
      .filter((file) => ORIGINAL.test(firstLine(file)) && !file.startsWith(BLOOD_DIR))
      .sort();
    expect(listedInSection('webtty-original files').sort()).toEqual(original);
  });

  test('every file the moves table names exists', () => {
    const table = PROVENANCE.slice(PROVENANCE.indexOf('## Moves and splits'));
    const targets = table
      .split('\n')
      .filter((row) => row.startsWith('| `'))
      .flatMap((row) => [...(row.split('|')[2] ?? '').matchAll(/`([\w/.-]+\.ts)`/g)])
      .map((m) => m[1] ?? '');
    expect(targets.length).toBeGreaterThan(0);
    expect(targets.filter((target) => !files.includes(target))).toEqual([]);
  });

  // The commit column is how a reader finds the move in `git log`, so it must be a commit
  // subject. Whether that subject exists is checked by hand: git history is not stable in a test.
  test('every moves table row names a conventional commit subject', () => {
    const table = PROVENANCE.slice(PROVENANCE.indexOf('## Moves and splits'));
    const commits = table
      .split('\n')
      .filter((row) => row.startsWith('| `'))
      .map((row) => (row.split('|')[3] ?? '').trim());
    expect(commits.length).toBeGreaterThan(0);
    expect(commits.filter((c) => !/^(refactor|fix)\(client\): \S/.test(c))).toEqual([]);
  });
});
