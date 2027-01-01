// Builds the native webtty (native/webtty, ADR 080) from a built dist/: copies the files the
// program embeds, then runs the Blood compiler (entry). `BLOOD` names the compiler, `--target`
// another platform; `BLOOD_CC` is then a C compiler that has that platform's headers.

import { spawnSync } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';

const root = path.resolve(import.meta.dirname, '..');
const dist = path.join(root, 'dist');
const native = path.join(root, 'native/webtty');
const assets = path.join(native, 'assets');

/** The embedded files: where they are in dist/, and what assets.c calls them. */
const FILES: [from: string, to: string][] = [
  ['client.html', 'client.html'],
  ['client.css', 'client.css'],
  ['client-browser.js', 'client-browser.js'],
  ['ghostty-vt-small.wasm', 'ghostty-vt-small.wasm'],
  ['client-blood.js', 'client-blood.js'],
  ['blood-vt.wasm', 'blood-vt.wasm'],
  ['THIRD_PARTY_LICENSES', 'THIRD_PARTY_LICENSES'],
  ['shell-integration/bash/webtty.bash', 'webtty.bash'],
  ['shell-integration/zsh/.zshenv', 'zshenv'],
];

if (!fs.existsSync(path.join(dist, 'client-browser.js'))) {
  console.error('dist/ is missing: run `bun run build` first');
  process.exit(1);
}

fs.rmSync(assets, { recursive: true, force: true });
fs.mkdirSync(assets);
for (const [from, to] of FILES) fs.copyFileSync(path.join(dist, from), path.join(assets, to));
fs.copyFileSync(path.join(root, 'LICENSE'), path.join(assets, 'LICENSE'));
const { version } = JSON.parse(fs.readFileSync(path.join(root, 'package.json'), 'utf8')) as {
  version: string;
};
fs.writeFileSync(path.join(assets, 'version'), version);

const at = process.argv.indexOf('--target');
const target = at > 0 ? process.argv[at + 1] : undefined;
const out = target ? `webtty-${target}` : 'webtty';
const args = ['build', ...(target ? ['--target', target] : []), '-o', out];
const built = spawnSync(process.env.BLOOD || 'blood', args, { cwd: native, stdio: 'inherit' });
if (built.error) console.error(`cannot run the Blood compiler: ${built.error.message}`);
if (built.status !== 0) process.exit(1);
const size = (fs.statSync(path.join(native, out)).size / 1048576).toFixed(1);
console.log(`✓ native/webtty/${out} (${size} MB)`);
