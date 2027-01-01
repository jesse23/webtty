// Builds the native webtty (native/webtty, ADR 080) from a built dist/: copies the files the
// program embeds, then runs the Blood compiler (entry). `BLOOD` names the compiler. `--target`
// takes one of the systems webtty is released for and builds it as it is released; `BLOOD_CC` is
// then a C compiler that can build for that system. `WEBTTY_VERSION` is the version it says, else
// that of package.json.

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
  ['blood-vt.wasm', 'blood-vt.wasm'],
  ['THIRD_PARTY_LICENSES', 'THIRD_PARTY_LICENSES'],
  ['shell-integration/bash/webtty.bash', 'webtty.bash'],
  ['shell-integration/zsh/.zshenv', 'zshenv'],
];

/**
 * The released systems, named as Node names them, and Blood's target for each. Linux is linked
 * with musl into a static program, which runs on any distribution, however old its libc.
 */
const SYSTEMS: Record<string, string> = {
  'darwin-arm64': 'macos-arm64',
  'darwin-x64': 'macos-x64',
  'linux-arm64': 'aarch64-unknown-linux-musl',
  'linux-x64': 'x86_64-unknown-linux-musl',
};

const at = process.argv.indexOf('--target');
const system = at > 0 ? process.argv[at + 1] : undefined;
if (at > 0 && !(system && Object.hasOwn(SYSTEMS, system))) {
  console.error(`--target takes one of ${Object.keys(SYSTEMS).join(', ')}`);
  process.exit(1);
}

if (!fs.existsSync(path.join(dist, 'client-browser.js'))) {
  console.error('dist/ is missing: run `bun run build` first');
  process.exit(1);
}

fs.rmSync(assets, { recursive: true, force: true });
fs.mkdirSync(assets);
for (const [from, to] of FILES) fs.copyFileSync(path.join(dist, from), path.join(assets, to));
fs.copyFileSync(path.join(root, 'LICENSE'), path.join(assets, 'LICENSE'));
const version =
  process.env.WEBTTY_VERSION ||
  (JSON.parse(fs.readFileSync(path.join(root, 'package.json'), 'utf8')) as { version: string })
    .version;
fs.writeFileSync(path.join(assets, 'version'), version);

const out = system ? `webtty-${system}` : 'webtty';
const args = ['build', ...(system ? ['--target', SYSTEMS[system]] : []), '-o', out];
// By default Blood builds for processors with AVX2, and on arm64 Linux for those newer than a
// Raspberry Pi 4. Every arm64 Mac has what it asks for there.
const anyCpu = system && system !== 'darwin-arm64' ? { BLOOD_CPU: 'generic' } : {};
const built = spawnSync(process.env.BLOOD || 'blood', args, {
  cwd: native,
  stdio: 'inherit',
  env: { ...process.env, ...anyCpu },
});
if (built.error) console.error(`cannot run the Blood compiler: ${built.error.message}`);
if (built.status !== 0) process.exit(1);
const size = (fs.statSync(path.join(native, out)).size / 1048576).toFixed(1);
console.log(`✓ native/webtty/${out} (${size} MB)`);
