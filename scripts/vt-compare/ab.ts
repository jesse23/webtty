// Compares the two engines and says what is the same, what is known to differ and what is new
// (CLI entry, ADR 079). A new difference, or a listed one that has gone, ends it with 1.
//
//   bun run test:ab            every case and 2000 random runs of each kind, for every change
//   bun run test:ab --full     6000 random runs of each kind, the page in Chrome, and the speed
//   ... --random output|resizes|shell|… (PROFILES in random.ts) --seed 7000 --runs 500   look further, or run one again
//   ... --wasm other.wasm      another build of Blood
//   ... --browser, --speed     only that part
//   ... --accept               write down how the listed differences look now (known-prints.json)

import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { parseArgs } from 'node:util';
import { enginePair } from './engines';
import { KNOWN, PRINTS, PRINTS_FILE } from './known';
import {
  judge,
  LISTS,
  type Part,
  type PartResult,
  type RandomKind,
  randomParts,
  runPart,
} from './parts';
import { PROFILES } from './random';
import { report } from './report';

const ROOT = path.resolve(import.meta.dir, '../..');
const PART_RUNS = 1000;

const { values } = parseArgs({
  options: {
    full: { type: 'boolean', default: false },
    browser: { type: 'boolean', default: false },
    speed: { type: 'boolean', default: false },
    random: { type: 'string' },
    seed: { type: 'string', default: '1' },
    runs: { type: 'string', default: '1' },
    wasm: { type: 'string' },
    part: { type: 'string' },
    accept: { type: 'boolean', default: false },
  },
});

/** Runs a command and returns its exit code and all it printed. */
async function run(cmd: string[], env: Record<string, string> = {}) {
  const child = Bun.spawn(cmd, {
    cwd: ROOT,
    env: { ...process.env, ...env },
    stdout: 'pipe',
    stderr: 'pipe',
  });
  const [out, err] = await Promise.all([
    new Response(child.stdout).text(),
    new Response(child.stderr).text(),
  ]);
  return { code: await child.exited, out, err };
}

/** One part in a process of its own. */
async function inChild(part: Part): Promise<PartResult> {
  const wasm = values.wasm ? ['--wasm', path.resolve(values.wasm)] : [];
  const args = ['--part', JSON.stringify(part), ...wasm];
  const { code, out, err } = await run([process.execPath, import.meta.path, ...args]);
  if (code !== 0) throw new Error(`${JSON.stringify(part)} ended with ${code}\n${err}`);
  return JSON.parse(out) as PartResult;
}

/** Runs the jobs, as many at a time as there are cores to spare. */
async function sideBySide<T>(jobs: readonly (() => Promise<T>)[]): Promise<T[]> {
  const results: T[] = [];
  let next = 0;
  const lane = async () => {
    while (next < jobs.length) {
      const at = next++;
      results[at] = await jobs[at]();
    }
  };
  await Promise.all(Array.from({ length: Math.max(2, os.availableParallelism() - 2) }, lane));
  return results;
}

/** The parts that the options ask for. */
function wanted(): Part[] {
  if (values.random) {
    return randomParts(
      { [values.random as RandomKind]: Number(values.runs) },
      PART_RUNS,
      Number(values.seed),
    );
  }
  const runs = values.full ? 6000 : 2000;
  return [
    ...(Object.keys(LISTS) as (keyof typeof LISTS)[]).map((list): Part => ({ list })),
    ...randomParts(
      Object.fromEntries(Object.keys(PROFILES).map((kind) => [kind, runs])),
      PART_RUNS,
    ),
  ];
}

/** The engine's own tests, on Blood. */
async function engineTests(): Promise<boolean> {
  const { code, err } = await run([process.execPath, 'run', 'test:blood'], {});
  const failed = err.split('\n').filter((line) => line.startsWith('(fail)'));
  console.log(`\nthe client's tests on Blood: ${err.match(/^ *\d+ pass$/m)?.[0].trim() ?? 'none'}`);
  for (const line of failed) console.log(`  ${line}`);
  if (code !== 0 && failed.length === 0) console.log(err.slice(-2000));
  return code === 0;
}

/** Writes the prints of the listed differences that were found; those that did not run stay. */
function accept(results: readonly PartResult[]): void {
  const listed = new Set(KNOWN.flatMap((group) => group.names));
  const found = results.flatMap((result) => result.found.map(({ name, print }) => [name, print]));
  const all = Object.entries({ ...PRINTS, ...Object.fromEntries(found) });
  const sorted = all.filter(([name]) => listed.has(name)).sort(([a], [b]) => (a < b ? -1 : 1));
  fs.writeFileSync(PRINTS_FILE, `${JSON.stringify(Object.fromEntries(sorted), null, 2)}\n`);
  console.log(`wrote ${sorted.length} prints to ${path.relative(ROOT, PRINTS_FILE)}`);
}

async function compareEngines(): Promise<boolean> {
  const parts = wanted();
  const alone = values.random !== undefined || values.wasm !== undefined;
  const [results, testsPass] = await Promise.all([
    sideBySide(parts.map((part) => () => inChild(part))),
    alone ? true : engineTests(),
  ]);
  const ok = report(results, judge(results, KNOWN, PRINTS)) && testsPass;
  if (values.accept) accept(results);
  return ok;
}

/** Both engines side by side, in Node, which has the engine of Chrome. It only tells. */
async function printSpeed(): Promise<void> {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'vt-compare-speed-'));
  try {
    const script = path.join(dir, 'speed.mjs');
    const source = path.join(import.meta.dir, 'speed.ts');
    await run([process.execPath, 'build', source, '--target', 'node', '--outfile', script]);
    const other = values.wasm ? [`other=${path.resolve(values.wasm)}`] : [];
    const { code, out, err } = await run(['node', script, 'src/client/vendor', ...other]);
    console.log(`\nspeed (only for information)\n${code === 0 ? out.trimEnd() : err}`);
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
}

if (values.part) {
  const result = runPart(
    JSON.parse(values.part) as Part,
    await enginePair(values.wasm),
    (name, print) => PRINTS[name] === print,
  );
  process.stdout.write(JSON.stringify(result));
} else {
  const start = performance.now();
  const only = values.browser || values.speed;
  let ok = only || (await compareEngines());
  if (values.browser || values.full) {
    const { comparePages } = await import('./browser');
    ok = (await comparePages()) && ok;
  }
  // Alone at the end: it only means something when nothing else runs
  if (values.speed || values.full) await printSpeed();
  console.log(`\n${ok ? 'PASS' : 'FAIL'} in ${Math.round((performance.now() - start) / 1000)} s`);
  process.exitCode = ok ? 0 : 1;
}
