// Builds Blood's pkg/vt with webtty's patches and wrapper to the vendored
// src/client/vendor/blood-vt/blood-vt.wasm and writes its sidecar (CLI entry, ADR 079).
//
//   bun scripts/build-blood-vt.ts --source <blood checkout> [--blood <compiler>]
//       [--out <file>]  write only the wasm there and leave the vendored one
//       [-- --opt z]    more flags for the compiler
//   bun scripts/build-blood-vt.ts --verify   check the vendored wasm (offline)
//
// The source is taken from the pinned commit of the checkout, which is not changed. The
// compiler is the release of that commit. BLOOD_WASM_LD names the linker for wasm, and the
// sidecar says which one it was.

import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { LICENSE_FILES, verifiedWasm, writePin } from './blood-vt/pin';

export const VENDOR_DIR = path.resolve(import.meta.dir, '../src/client/vendor/blood-vt');

/** The Blood release that webtty builds from. */
export const RELEASE = {
  repo: 'https://github.com/anomalyco/blood',
  version: '0.0.30',
  commit: 'c28f09053cb2fdabfd3bd6ee6aa8222ad3614309',
};

export interface BuildOptions {
  source: string;
  blood: string;
  out?: string;
  flags: string[];
}

/** Reads the command line; null when it asks for `--verify`. */
export function parseArgs(argv: string[]): BuildOptions | null {
  if (argv[0] === '--verify') return null;
  const end = argv.indexOf('--');
  const own = end < 0 ? argv : argv.slice(0, end);
  const options: BuildOptions = {
    source: '',
    blood: 'blood',
    flags: end < 0 ? [] : argv.slice(end + 1),
  };
  for (let i = 0; i < own.length; i += 2) {
    const value = own[i + 1];
    if (value === undefined) throw new Error(`${own[i]} needs a value`);
    if (own[i] === '--source') options.source = path.resolve(value);
    else if (own[i] === '--blood') options.blood = value;
    else if (own[i] === '--out') options.out = path.resolve(value);
    else throw new Error(`unknown option ${own[i]}`);
  }
  if (!options.source) throw new Error('--source <blood checkout> is missing');
  return options;
}

function run(cmd: string[], cwd: string): void {
  const { exitCode, stdout, stderr } = Bun.spawnSync(cmd, { cwd, stdout: 'pipe', stderr: 'pipe' });
  if (exitCode !== 0) throw new Error(`${cmd.join(' ')}\n${stdout}${stderr}`);
}

/** What a tool answers to `--version`, its first line. */
export function versionOf(tool: string): string {
  const { exitCode, stdout } = Bun.spawnSync([tool, '--version'], { stdout: 'pipe' });
  const [line] = stdout.toString().split('\n');
  if (exitCode !== 0 || line === '') throw new Error(`${tool} does not say its version`);
  return line;
}

/** Builds in a temporary copy of the pinned source, so the checkout stays as it is. */
export function build(options: BuildOptions, dir = VENDOR_DIR): Uint8Array {
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'blood-vt-'));
  try {
    const tree = path.join(tmp, 'blood');
    const tar = path.join(tmp, 'blood.tar');
    fs.mkdirSync(tree);
    run(['git', 'archive', '-o', tar, RELEASE.commit], options.source);
    run(['tar', '-xf', tar], tree);
    for (const patch of fs.readdirSync(path.join(dir, 'patches')).sort()) {
      run(['git', 'apply', path.join(dir, 'patches', patch)], tree);
    }
    fs.cpSync(path.join(dir, 'wrapper'), path.join(tree, 'pkg/vtwasm'), { recursive: true });
    const out = path.join(tmp, 'out.wasm');
    const target = ['--target', 'wasm32-unknown-unknown', '--emit', 'cdylib', '--release'];
    run([options.blood, 'build', 'vtwasm', ...target, ...options.flags, '-o', out], tree);
    if (!options.out) {
      for (const file of LICENSE_FILES)
        fs.copyFileSync(path.join(tree, file), path.join(dir, file));
    }
    return new Uint8Array(fs.readFileSync(out));
  } finally {
    fs.rmSync(tmp, { recursive: true, force: true });
  }
}

if (import.meta.main) {
  try {
    const options = parseArgs(process.argv.slice(2));
    if (!options) {
      const { pin } = verifiedWasm(VENDOR_DIR);
      console.log(`ok: ${pin.file}, Blood ${pin.version}, ${pin.size} bytes`);
    } else {
      const tools = {
        compiler: versionOf(options.blood),
        linker: versionOf(process.env.BLOOD_WASM_LD ?? 'wasm-ld'),
      };
      const wasm = build(options);
      if (options.out) fs.writeFileSync(options.out, wasm);
      else writePin(VENDOR_DIR, wasm, { ...RELEASE, flags: options.flags, ...tools });
      console.log(`built ${options.out ?? 'the vendored wasm'}: ${wasm.byteLength} bytes`);
    }
  } catch (error) {
    console.error(error instanceof Error ? error.message : error);
    process.exit(1);
  }
}
