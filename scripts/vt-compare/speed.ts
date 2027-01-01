// Compares the size, speed and memory of the two engines (CLI entry, ADR 079). Other builds
// of Blood's wasm can be named as well. A browser runs V8, so it runs in Node, as
// `bun run test:ab --speed` does it:
//
//   bun build scripts/vt-compare/speed.ts --target node --outfile <tmp>/speed.mjs
//   node <tmp>/speed.mjs src/client/vendor [--inputs <folder of .vt files>] [name=x.wasm ...]

import fs from 'node:fs';
import path from 'node:path';
import { gzipSync } from 'node:zlib';
import { loadBlood } from '../../src/client/vendor/blood/load-blood';
import { Ghostty } from '../../src/client/vendor/ghostty-web';
import { madeInputs, recordedInputs } from './inputs';
import { type Contender, compare } from './speed-run';

const MAX_BYTES = 5_000_000;
const ROUNDS = 5;
const SIZE = [120, 40] as const;
const CONFIG = { scrollbackLines: 10000, colorScheme: 'dark' as const };

const [vendor, ...rest] = process.argv.slice(2);
if (!vendor) throw new Error('give the vendor folder, src/client/vendor');

const inputsAt = rest.indexOf('--inputs');
const inputsDir = inputsAt < 0 ? null : rest.splice(inputsAt, 2)[1];
const files: [name: string, file: string][] = [
  ['ghostty', path.join(vendor, 'ghostty-vt/ghostty-vt-small.wasm')],
  ['blood', path.join(vendor, 'blood/blood-vt.wasm')],
  ...rest.map((arg) => arg.split('=') as [string, string]),
];

// As a data URL: Node has no fetch for files
const load = (name: string, file: string) => {
  const url = `data:application/wasm;base64,${fs.readFileSync(file).toString('base64')}`;
  return name === 'ghostty' ? Ghostty.load(url) : loadBlood(url);
};
const contenders: Contender[] = [];
for (const [name, file] of files) {
  const engine = await load(name, file);
  contenders.push({ name, make: () => engine.createTerminal(...SIZE, CONFIG) });
}

const row = (label: string, cells: (string | number)[]) =>
  console.log(label.padEnd(26), cells.map((cell) => String(cell).padStart(10)).join(''));
const inputs = inputsDir ? recordedInputs(inputsDir, MAX_BYTES) : madeInputs(MAX_BYTES);

row(
  '',
  files.map(([name]) => name),
);
const wasm = files.map(([, file]) => fs.readFileSync(file));
row(
  'wasm, KB',
  wasm.map((bytes) => Math.round(bytes.length / 1000)),
);
row(
  'wasm gzip, KB',
  wasm.map((bytes) => Math.round(gzipSync(bytes, { level: 9 }).length / 1000)),
);
for (const [name, data] of inputs) {
  const { unit, medians } = compare(contenders, data, ROUNDS);
  row(
    `${name}, ${unit}`,
    medians.map((value) => value.toFixed(0)),
  );
}
const memory: string[] = [];
const [full] = [...inputs.values()].sort((a, b) => b.length - a.length);
for (const [name, file] of files) {
  const engine = await load(name, file);
  engine.createTerminal(...SIZE, CONFIG).write(full);
  const { memory: pages } = (engine as unknown as { ex: { memory: WebAssembly.Memory } }).ex;
  memory.push((pages.buffer.byteLength / 1048576).toFixed(1));
}
row('wasm memory when full, MB', memory);
