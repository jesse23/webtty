// The launcher in the folders that npm, npx, bunx, Bun and pnpm make, on systems that `uname`
// pretends, with a stand-in for the program (ADR 082).
import { afterAll, beforeAll, describe, expect, test } from 'bun:test';
import { spawn } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { SYSTEM_PACKAGE } from './packages';

const PROGRAM = `#!/bin/sh
case $1 in
  wait) trap 'echo got TERM; exit 5' TERM; echo ready $$; while :; do sleep 0.05; done ;;
  cat) cat ;;
  env) env ;;
  *) echo "$0"; for a in "$@"; do echo "<$a>"; done; exit 9 ;;
esac
`;
const LINUX = 'Linux 6.8.0-45-generic x86_64';
let root: string;
let count = 0;

beforeAll(() => {
  root = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'webtty launcher-')));
});
afterAll(() => fs.rmSync(root, { recursive: true, force: true }));

function write(file: string, text: string): string {
  fs.mkdirSync(path.dirname(file), { recursive: true });
  fs.writeFileSync(file, text, { mode: 0o755 });
  return file;
}

/** A folder with `webtty` in `main`, and the programs of `systems` in `beside`/node_modules. */
function install(main: string, beside: string, systems = ['linux-x64']) {
  const base = path.join(root, `with space ${count++}`);
  const text = fs.readFileSync(path.join(import.meta.dir, 'launcher.sh'), 'utf8');
  const launcher = write(
    path.join(base, main, 'bin/webtty'),
    text.replaceAll('SYSTEM_PACKAGE', SYSTEM_PACKAGE),
  );
  const programs = systems.map((system) =>
    write(path.join(base, beside, 'node_modules', `${SYSTEM_PACKAGE}${system}`, 'webtty'), PROGRAM),
  );
  return { base, launcher, programs };
}

function link(base: string, at: string, to: string): string {
  const file = path.join(base, at);
  fs.mkdirSync(path.dirname(file), { recursive: true });
  fs.symlinkSync(to, file);
  return file;
}

/** PATH with a `uname` that says `system`. */
function pretend(system: string): string {
  const folder = path.join(root, `uname ${system}`);
  write(path.join(folder, 'uname'), `#!/bin/sh\necho '${system}'\n`);
  return `${folder}:${process.env.PATH}`;
}

function run(argv: string[], system = LINUX, options: { cwd?: string; input?: string } = {}) {
  const env = { ...process.env, PATH: pretend(system), CDPATH: '/' };
  const stdin = options.input === undefined ? 'ignore' : Buffer.from(options.input);
  const done = Bun.spawnSync(argv, { cwd: options.cwd, env, stdin });
  return {
    code: done.exitCode,
    out: done.stdout.toString(),
    err: done.stderr.toString(),
  };
}

describe('the launcher finds the program', () => {
  const GLOBAL = 'lib/node_modules/webtty';
  test.each([
    ['nested, as npm install -g', GLOBAL, GLOBAL, 'bin/webtty', `../${GLOBAL}/bin/webtty`],
    [
      'beside, as npx, bunx and Bun',
      'node_modules/webtty',
      '.',
      'node_modules/.bin/webtty',
      '../webtty/bin/webtty',
    ],
    [
      'in a folder above',
      'a/b/node_modules/webtty',
      '.',
      'a/b/webtty',
      'node_modules/webtty/bin/webtty',
    ],
    [
      'behind two links, as pnpm',
      'node_modules/.pnpm/webtty@3/node_modules/webtty',
      'node_modules/.pnpm/webtty@3',
      'node_modules/webtty',
      '.pnpm/webtty@3/node_modules/webtty',
    ],
  ])('%s', (_, main, beside, at, to) => {
    const { base, programs } = install(main, beside);
    let start = link(base, at, to);
    if (fs.statSync(start).isDirectory()) start = path.join(start, 'bin/webtty');
    expect(run([start])).toEqual({ code: 9, out: `${programs[0]}\n`, err: '' });
    // Also through a link with a full path, and one in the folder one is in
    expect(run([link(base, 'x/full', start)]).out).toBe(`${programs[0]}\n`);
    link(base, 'x/short', './full');
    expect(run(['./short'], LINUX, { cwd: path.join(base, 'x') }).out).toBe(`${programs[0]}\n`);
    expect(run(['sh', 'short'], LINUX, { cwd: path.join(base, 'x') }).out).toBe(`${programs[0]}\n`);
  });

  test('the nearest one, if there are two', () => {
    const { base, launcher, programs } = install('node_modules/webtty', 'node_modules/webtty');
    write(path.join(base, 'node_modules', `${SYSTEM_PACKAGE}linux-x64`, 'webtty'), 'exit 1');
    expect(run([launcher]).out).toBe(`${programs[0]}\n`);
  });

  test.each([
    ['Linux 6.12.1 aarch64', 'linux-arm64'],
    ['Linux 6.8.0-45-generic x86_64', 'linux-x64'],
    ['Darwin 24.0.0 arm64', 'darwin-arm64'],
  ])('%s: the one of %s', (system, wanted) => {
    const all = ['darwin-arm64', 'darwin-x64', 'linux-arm64', 'linux-x64'];
    const { launcher, programs } = install('node_modules/webtty', '.', all);
    expect(run([launcher], system).out).toBe(`${programs[all.indexOf(wanted)]}\n`);
  });
});

describe('the launcher hands on', () => {
  test('arguments, exit code and stdin', () => {
    const { launcher, programs } = install('node_modules/webtty', '.');
    const args = ['', 'a  b', '*', '$HOME', '-n', "it's", 'line\nbreak', '--'];
    const lines = args.map((a) => `<${a}>\n`).join('');
    expect(run([launcher, 'x', ...args])).toEqual({
      code: 9,
      out: `${programs[0]}\n<x>\n${lines}`,
      err: '',
    });
    expect(run([launcher, 'cat'], LINUX, { input: 'a\0b\n' }).out).toBe('a\0b\n');
  });

  test('the environment, without variables of its own', () => {
    const { launcher } = install('node_modules/webtty', '.');
    const { out } = run([launcher, 'env']);
    expect(out).toContain('CDPATH=/\n');
    expect(out).not.toMatch(/^wt_/m);
  });

  test('signals: the program has the process', async () => {
    const { launcher } = install('node_modules/webtty', '.');
    const child = spawn(launcher, ['wait'], { env: { ...process.env, PATH: pretend(LINUX) } });
    let out = '';
    child.stdout.on('data', (data) => {
      out += data;
      if (out === `ready ${child.pid}\n`) child.kill('SIGTERM');
    });
    const code = await new Promise((resolve) => child.once('close', resolve));
    expect([code, out]).toEqual([5, `ready ${child.pid}\ngot TERM\n`]);
  });
});

describe('the launcher says what is missing', () => {
  test.each([
    ['FreeBSD 14.1-RELEASE amd64', 'FreeBSD amd64'],
    ['Linux 6.1.0 armv7l', 'Linux armv7l'],
    ['MINGW64_NT-10.0-22631 3.5.4 x86_64', 'MINGW64_NT-10.0-22631 x86_64'],
  ])('no version 3 for it: %s', (system, name) => {
    const { launcher } = install('node_modules/webtty', '.');
    expect(run([launcher], system)).toEqual({
      code: 1,
      out: '',
      err: `webtty: version 3 runs on macOS and Linux, on arm64 and x64, and not on ${name}.\nVersion 2 may, with Node: npx webtty@2\n`,
    });
  });

  test('macOS 14', () => {
    const { launcher } = install('node_modules/webtty', '.', ['darwin-arm64']);
    expect(run([launcher], 'Darwin 23.6.0 arm64')).toEqual({
      code: 1,
      out: '',
      err: 'webtty: version 3 needs macOS 15 or later.\nVersion 2 runs on older ones, with Node: npx webtty@2\n',
    });
  });

  test('the package of the system', () => {
    const { launcher } = install('node_modules/webtty', '.', ['linux-arm64']);
    expect(run([launcher])).toEqual({
      code: 1,
      out: '',
      err: `webtty: its program for this system, the package ${SYSTEM_PACKAGE}linux-x64, is not installed.\nInstall webtty again with optional packages, in npm with --include=optional, and not by copying node_modules.\n`,
    });
  });
});
