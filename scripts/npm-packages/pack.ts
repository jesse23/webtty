// Makes the npm packages of webtty 3 from programs that are built and tested (entry, ADR 082):
//
//   bun run pack:npm <version> <folder with webtty-<system>> <folder for the .tgz files> [commit]
//
// It builds no program. `"private": true` is in each package, so none can be published, unless
// it is told the commit of a release (ADR 083). `SHA256SUMS` goes with them.

import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { writeSums } from './checksums';
import { writeFolders } from './folders';
import { MAIN_FILES, MAIN_PACKAGE, SYSTEM_FILES } from './packages';

/** What `npm pack --json` tells of a package. */
interface Packed {
  filename: string;
  size: number;
  unpackedSize: number;
  files: { path: string }[];
}

/** Packs `folder` into `out`. */
async function npmPack(folder: string, out: string): Promise<Packed> {
  const args = ['pack', '--json', '--pack-destination', out];
  const child = Bun.spawn(['npm', ...args], { cwd: folder, stdout: 'pipe', stderr: 'pipe' });
  const [text, errors, code] = await Promise.all([
    new Response(child.stdout).text(),
    new Response(child.stderr).text(),
    child.exited,
  ]);
  if (code !== 0) throw new Error(`npm pack: ${errors}`);
  const told = JSON.parse(text);
  return (Array.isArray(told) ? told : Object.values(told))[0] as Packed;
}

const [version, programs, given, commit] = process.argv.slice(2);
if (!version || !programs || !given) {
  console.error(
    'usage: bun run pack:npm <version> <folder of the programs> <folder for the packages> [commit]',
  );
  process.exit(1);
}
const out = path.resolve(given);
fs.mkdirSync(out, { recursive: true });
const work = fs.mkdtempSync(path.join(os.tmpdir(), 'webtty-pack-'));
try {
  const folders = writeFolders(version, programs, work, commit || undefined);
  const packed = await Promise.all(folders.map(({ folder }) => npmPack(folder, work)));
  for (const [i, { name }] of folders.entries()) {
    const { filename, size, unpackedSize, files } = packed[i];
    const wanted = [...(name === MAIN_PACKAGE ? MAIN_FILES : SYSTEM_FILES)].sort().join(', ');
    const found = files.map((file) => file.path).sort();
    if (found.join(', ') !== wanted)
      throw new Error(`${name} would have ${found.join(', ')}, and not ${wanted}`);
    console.log(`${filename}: ${size} bytes, unpacked ${unpackedSize}: ${wanted}`);
  }
  // Only now: with one package that is wrong there are none
  for (const { filename } of packed)
    fs.copyFileSync(path.join(work, filename), path.join(out, filename));
  const checksum = writeSums(out);
  console.log(`checksum=${checksum}`);
  if (process.env.GITHUB_OUTPUT)
    fs.appendFileSync(process.env.GITHUB_OUTPUT, `checksum=${checksum}\n`);
} finally {
  fs.rmSync(work, { recursive: true, force: true });
}
