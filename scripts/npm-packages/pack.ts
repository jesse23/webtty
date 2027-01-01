// Makes the npm packages of webtty 3 from programs that are built and tested (entry, ADR 082):
//
//   bun run pack:npm <version> <folder with webtty-<system>> <folder for the .tgz files>
//
// It builds no program, and `"private": true` is in each package, so none can be published.

import { spawnSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { writeFolders } from './folders';
import { MAIN_FILES, MAIN_PACKAGE, SYSTEM_FILES } from './packages';

/** What `npm pack --json` tells of a package. */
interface Packed {
  filename: string;
  size: number;
  unpackedSize: number;
  files: { path: string }[];
}

/** Packs `folder` into `out`, or with `dryRun` only says what would be in it. */
function npmPack(folder: string, out: string, dryRun = false): Packed {
  const args = ['pack', '--json', '--pack-destination', out, ...(dryRun ? ['--dry-run'] : [])];
  const done = spawnSync('npm', args, { cwd: folder, encoding: 'utf8' });
  if (done.status !== 0) throw new Error(`npm pack: ${done.error ?? done.stderr}`);
  const told = JSON.parse(done.stdout);
  return (Array.isArray(told) ? told : Object.values(told))[0] as Packed;
}

const [version, programs, given] = process.argv.slice(2);
if (!version || !programs || !given) {
  console.error(
    'usage: bun run pack:npm <version> <folder of the programs> <folder for the packages>',
  );
  process.exit(1);
}
const out = path.resolve(given);
fs.mkdirSync(out, { recursive: true });
const work = fs.mkdtempSync(path.join(os.tmpdir(), 'webtty-pack-'));
try {
  for (const { name, folder } of writeFolders(version, programs, work)) {
    const wanted = [...(name === MAIN_PACKAGE ? MAIN_FILES : SYSTEM_FILES)].sort().join(', ');
    const found = npmPack(folder, out, true).files.map((file) => file.path);
    if (found.sort().join(', ') !== wanted)
      throw new Error(`${name} would have ${found.join(', ')}, and not ${wanted}`);
    const { filename, size, unpackedSize } = npmPack(folder, out);
    console.log(`${filename}: ${size} bytes, unpacked ${unpackedSize}: ${wanted}`);
  }
} finally {
  fs.rmSync(work, { recursive: true, force: true });
}
