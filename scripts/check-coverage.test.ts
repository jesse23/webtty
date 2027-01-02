import { afterEach, describe, expect, test } from 'bun:test';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import {
  coverageFailures,
  type FileCoverage,
  formatTotals,
  isCounted,
  NOT_LOADED,
  PURE_MODULES,
  parseLcov,
  ratio,
  runCoverageCheck,
  sourceFiles,
  TARGET,
  totalsOf,
} from './check-coverage';

const REPO_ROOT = path.join(import.meta.dir, '..');

const covered = (file: string, lines = 10, functions = 2): FileCoverage => ({
  file,
  linesFound: lines,
  linesHit: lines,
  functionsFound: functions,
  functionsHit: functions,
});

/** Every pure module fully covered, so a test sees only the failure it sets up. */
const allPure = (): FileCoverage[] => PURE_MODULES.map((file) => covered(file));

const lcov = (...records: FileCoverage[]): string =>
  records
    .map((r) =>
      [
        `SF:${r.file}`,
        'FN:1,f',
        `FNF:${r.functionsFound}`,
        `FNH:${r.functionsHit}`,
        'DA:1,1',
        `LF:${r.linesFound}`,
        `LH:${r.linesHit}`,
        'end_of_record',
      ].join('\n'),
    )
    .join('\n');

let tmpRoots: string[] = [];

function tmpRepo(report?: string): string {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'webtty-cov-'));
  tmpRoots.push(root);
  if (report !== undefined) {
    fs.mkdirSync(path.join(root, 'coverage'));
    fs.writeFileSync(path.join(root, 'coverage', 'lcov.info'), report);
  }
  return root;
}

afterEach(() => {
  for (const root of tmpRoots) fs.rmSync(root, { recursive: true, force: true });
  tmpRoots = [];
});

describe('parseLcov', () => {
  test('reads each record with its line and function counts', () => {
    const record = {
      file: 'src/a.ts',
      linesFound: 4,
      linesHit: 3,
      functionsFound: 2,
      functionsHit: 1,
    };
    expect(parseLcov(lcov(record), '/repo')).toEqual([record]);
  });

  test('makes absolute paths relative to the root', () => {
    const [file] = parseLcov('SF:/repo/src/b.ts\nLF:1\nLH:1\nend_of_record\n', '/repo');
    expect(file?.file).toBe('src/b.ts');
  });

  test('a record without end_of_record, and stray lines, are dropped', () => {
    expect(parseLcov('TN:\nLF:3\nSF:src/c.ts\nLF:2\n', '/repo')).toEqual([]);
  });

  test('missing counters read as zero', () => {
    expect(parseLcov('SF:src/d.ts\nend_of_record', '/repo')).toEqual([
      { file: 'src/d.ts', linesFound: 0, linesHit: 0, functionsFound: 0, functionsHit: 0 },
    ]);
  });
});

describe('isCounted', () => {
  const cases: [string, boolean][] = [
    ['src/client/terminal/terminal.ts', true],
    ['src/client/app/start-client.ts', true],
    ['src/new.ts', true],
    ['src/client/test-support/wasm.ts', false],
    ['src/client/features/kitty/graphics/test-support/graphics-harness.ts', false],
    ['src/client/app/start-client.test.ts', false],
    ['scripts/build.ts', false],
  ];
  for (const [file, counted] of cases) {
    test(`${file} → ${counted}`, () => expect(isCounted(file)).toBe(counted));
  }
});

describe('the targets (architecture SPEC "Testing")', () => {
  test('95% of the lines, 90% of the functions', () => {
    expect(TARGET).toEqual({ lines: 0.95, functions: 0.9 });
  });

  test('every pure module exists and counts', () => {
    for (const file of PURE_MODULES) {
      expect(fs.existsSync(path.join(REPO_ROOT, file))).toBe(true);
      expect(isCounted(file)).toBe(true);
    }
  });
});

describe('ratio', () => {
  test('a share of what was found; nothing found is all of it', () => {
    expect(ratio(1, 4)).toBe(0.25);
    expect(ratio(0, 0)).toBe(1);
  });
});

describe('totalsOf and formatTotals', () => {
  test('sums what counts and skips test code', () => {
    const totals = totalsOf([
      covered('src/client/a.ts', 10, 2),
      { ...covered('src/client/terminal/b.ts', 10, 2), linesHit: 5, functionsHit: 1 },
      covered('src/client/c.test.ts', 100, 100),
    ]);
    expect(totals).toEqual({ linesFound: 20, linesHit: 15, functionsFound: 4, functionsHit: 3 });
    expect(formatTotals(totals)).toBe('lines 75.00% (≥ 95.00%), functions 75.00% (≥ 90.00%)');
  });
});

describe('coverageFailures', () => {
  test('none when the page and every pure module meet their target', () => {
    expect(coverageFailures(allPure())).toEqual([]);
  });

  test('the page under its line or function share', () => {
    const low = { ...covered('src/client/x.ts', 10000, 1000), linesHit: 9000, functionsHit: 800 };
    // The listed pure modules count too, hence not exactly 90 and 80.
    expect(coverageFailures([...allPure(), low])).toEqual([
      expect.stringMatching(/^lines 90\.\d\d% < 95\.00%$/),
      expect.stringMatching(/^functions 8\d\.\d\d% < 90\.00%$/),
    ]);
  });

  test('a pure module not at 100% lines, or not loaded at all', () => {
    const [partial, missing] = PURE_MODULES;
    const files = allPure()
      .filter((file) => file.file !== missing)
      .map((file) => (file.file === partial ? { ...file, linesHit: 9 } : file));
    expect(coverageFailures(files)).toEqual([
      `${partial}: pure module at 9/10 lines, not 100%`,
      `${missing}: pure module not loaded by any test`,
    ]);
  });
});

describe('source files no test loads', () => {
  const cases: [string, string[], string[]][] = [
    // name, sources, failures
    ['a loaded source passes', ['src/client/a.ts'], []],
    [
      'a source with no record fails',
      ['src/client/new.ts'],
      ['src/client/new.ts: not loaded by any test (add a test, or list it in NOT_LOADED)'],
    ],
    ['a listed type-only module or entry passes', [...NOT_LOADED], []],
  ];
  for (const [name, sources, failures] of cases) {
    test(name, () => {
      expect(coverageFailures([...allPure(), covered('src/client/a.ts')], sources)).toEqual(
        failures,
      );
    });
  }

  test('every NOT_LOADED entry exists and counts', () => {
    for (const file of NOT_LOADED) {
      expect(fs.existsSync(path.join(REPO_ROOT, file))).toBe(true);
      expect(isCounted(file)).toBe(true);
    }
  });

  test('sourceFiles lists src/ .ts sources, skipping test code and .d.ts', () => {
    const root = tmpRepo();
    for (const file of [
      'src/a.ts',
      'src/client/b.ts',
      'src/client/b.test.ts',
      'src/client/test-support/fake.ts',
      'src/client/types.d.ts',
      'src/client/c.css',
    ]) {
      fs.mkdirSync(path.dirname(path.join(root, file)), { recursive: true });
      fs.writeFileSync(path.join(root, file), '');
    }
    expect(sourceFiles(root)).toEqual(['src/a.ts', 'src/client/b.ts']);
    expect(sourceFiles(tmpRepo())).toEqual([]);
  });

  test('runCoverageCheck fails on a source file missing from the report', () => {
    const root = tmpRepo(lcov(...allPure()));
    fs.mkdirSync(path.join(root, 'src', 'client'), { recursive: true });
    fs.writeFileSync(path.join(root, 'src', 'client', 'x.ts'), '');
    const lines: string[] = [];
    expect(runCoverageCheck(root, (line) => lines.push(line))).toBe(1);
    expect(lines).toContain(
      'coverage: src/client/x.ts: not loaded by any test (add a test, or list it in NOT_LOADED)',
    );
  });
});

describe('runCoverageCheck', () => {
  test('fails with a hint when there is no report', () => {
    const lines: string[] = [];
    expect(runCoverageCheck(tmpRepo(), (line) => lines.push(line))).toBe(1);
    expect(lines[0]).toEndWith('not found; run bun test --coverage --coverage-reporter=lcov first');
  });

  test('prints the shares and passes when the targets are met', () => {
    const lines: string[] = [];
    expect(runCoverageCheck(tmpRepo(lcov(...allPure())), (line) => lines.push(line))).toBe(0);
    expect(lines).toHaveLength(2);
    expect(lines.at(-1)).toBe(
      `coverage targets met (${PURE_MODULES.length} pure modules at 100% lines)`,
    );
  });

  test('prints each failure and returns 1', () => {
    const lines: string[] = [];
    const report = lcov(...allPure(), { ...covered('src/client/x.ts', 1000), linesHit: 0 });
    expect(runCoverageCheck(tmpRepo(report), (line) => lines.push(line))).toBe(1);
    expect(lines).toContainEqual(expect.stringMatching(/^coverage: lines \d\d\.\d\d% < 95\.00%$/));
    expect(lines.at(-1)).toStartWith('1 coverage target(s) missed');
  });
});
