// Installs the packed npm packages with npm, npx, bunx and Bun from a registry on this machine
// and uses each (entry, ADR 082): version, server, session, a command in it, stop. Then the
// update from webtty 2 and back, and what one sees where the program is missing.
//
//   bun run try:npm <folder with the .tgz files>
//
// The tests run side by side, each in a home of its own; the log of one that fails is printed.

import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { checkSums } from './checksums';
import { packageOf, SYSTEMS, type System } from './packages';
import { startRegistry } from './registry';
import { Sandbox, same } from './sandbox';

/** The last version 2, which users come from. */
const OLD = '2.3.2';
const HERE = `${process.platform}-${process.arch}` as System;
/** node-pty, which version 2 needs, has no build for musl. */
const MUSL = process.platform === 'linux' && fs.existsSync('/etc/alpine-release');

const packages = process.argv[2];
if (!packages) {
  console.error('usage: bun run try:npm <folder of the packages>');
  process.exit(1);
}
checkSums(packages, process.env.WEBTTY_CHECKSUM);
const main = fs.readdirSync(packages).find((name) => /^webtty-\d/.test(name));
if (!main) throw new Error(`no webtty-<version>.tgz in ${packages}`);
const NEW = main.slice('webtty-'.length, -'.tgz'.length);

type Test = (box: Sandbox) => Promise<void>;
const npm = (...args: string[]) => ['npm', 'install', '-g', ...args];
const bun = (...args: string[]) => ['bun', 'add', '-g', ...args];

/** From version 2, with its server running, to this one and back, with the same config. */
const update =
  (install: (...args: string[]) => string[], tool: 'npm' | 'bun'): Test =>
  async (box) => {
    const webtty = box.bin(tool);
    await box.ok(install(`webtty@${OLD}`));
    same('--version', (await box.ok([...webtty, '--version'])).out.trim(), OLD);
    if (!MUSL) await box.ok([...webtty, 'start']);
    await box.ok(install(`webtty@${NEW}`));
    if (!MUSL) {
      const { out, err } = await box.ok([...webtty, 'start']);
      same('start', out.trim(), 'webtty is already running');
      same('the note on the old server', err.includes('has lost its page'), true);
      await box.stop(webtty);
    }
    await box.use(webtty, NEW);
    await box.ok(install(`webtty@${OLD}`));
    if (MUSL) same('--version', (await box.ok([...webtty, '--version'])).out.trim(), OLD);
    else await box.use(webtty, OLD);
    box.configUnchanged();
  };

const inProject = (box: Sandbox) => [path.join(box.root, 'project/node_modules/.bin/webtty')];

/** What one sees after an install without optional packages; then the test does what it says. */
async function leftOut(box: Sandbox, install: string[]): Promise<void> {
  await box.ok(install);
  const { code, out, err } = await box.run([...inProject(box), '--version']);
  const name = `webtty: its program for this system, the package ${packageOf(HERE)}, is not installed.`;
  same('the message', [code, out, err.split('\n')[0]], [1, '', name]);
}

const tests: Record<string, Test> = {
  'npm install -g': async (box) => {
    await box.ok(npm('webtty'));
    await box.use(box.bin('npm'), NEW);
  },
  'npm install -g --ignore-scripts': async (box) => {
    await box.ok(npm('--ignore-scripts', 'webtty'));
    await box.use(box.bin('npm'), NEW);
  },
  npx: (box) => box.use(['npx', '--yes', 'webtty'], NEW),
  bunx: (box) => box.use(['bunx', 'webtty'], NEW),
  'bun add -g': async (box) => {
    await box.ok(bun('webtty'));
    await box.use(box.bin('bun'), NEW);
  },
  'npm install in a project': async (box) => {
    await box.ok(['npm', 'init', '-y']);
    await box.ok(['npm', 'install', 'webtty']);
    await box.use(inProject(box), NEW);
  },
  'bun add in a project, isolated': async (box) => {
    fs.writeFileSync(path.join(box.root, 'project/package.json'), '{"name":"project"}');
    await box.ok(['bun', 'add', '--linker', 'isolated', 'webtty']);
    await box.use(inProject(box), NEW);
  },
  'update with npm, and back': update(npm, 'npm'),
  'update with bun, and back': update(bun, 'bun'),
  // With -g npm takes no notice of --omit=optional
  'without optional packages, npm': async (box) => {
    await box.ok(['npm', 'init', '-y']);
    await leftOut(box, ['npm', 'install', '--omit=optional', 'webtty']);
    await box.ok(['npm', 'install', '--include=optional', 'webtty']);
    same('--version', (await box.ok([...inProject(box), '--version'])).out.trim(), NEW);
  },
  'without optional packages, Bun': async (box) => {
    await leftOut(box, ['bun', 'add', '--omit', 'optional', 'webtty']);
    await box.ok(['bun', 'add', 'webtty']);
    same('--version', (await box.ok([...inProject(box), '--version'])).out.trim(), NEW);
  },
};

if (HERE === 'darwin-arm64') {
  const intel = ['arch', '-x86_64', '/bin/sh', '-c', 'exec "$@"', 'sh'];
  tests['as an Intel Node on an arm64 Mac'] = async (box) => {
    await box.ok(npm('--cpu=x64', 'webtty'));
    await box.use(box.bin('npm'), NEW);
    await box.use([...intel, ...box.bin('npm')], NEW);
  };
  tests['installed for arm64, started under Rosetta'] = async (box) => {
    await box.ok(npm('webtty'));
    await box.use([...intel, ...box.bin('npm')], NEW);
  };
}

/** Where there is no program, npm and Bun have to leave version 2 in place. */
const refused: Record<string, Test> = {
  'npm install -g is refused': async (box) => {
    await box.ok(npm(`webtty@${OLD}`));
    const { code, err } = await box.run(npm('webtty'));
    same('exit code', code === 0, false);
    same('the message', err.includes('EBADPLATFORM'), true);
    same('--version', (await box.ok([...box.bin('npm'), '--version'])).out.trim(), OLD);
  },
  'npx is refused, npx webtty@2 is not': async (box) => {
    const { code, err } = await box.run(['npx', '--yes', 'webtty', '--version']);
    same('exit code', code === 0, false);
    same('the message', err.includes('EBADPLATFORM'), true);
    same('npx webtty@2', (await box.ok(['npx', '--yes', 'webtty@2', '--version'])).out.trim(), OLD);
  },
  'bun add -g skips it': async (box) => {
    await box.ok(bun(`webtty@${OLD}`));
    const { out, err } = await box.run(bun('webtty'));
    same('the message', (out + err).includes('unsupported platform'), true);
    same('--version', (await box.ok([...box.bin('bun'), '--version'])).out.trim(), OLD);
  },
};

const parent = fs.mkdtempSync(path.join(fs.realpathSync(os.tmpdir()), 'webtty-install-'));
const registry = await startRegistry(packages);
const todo = Object.entries(SYSTEMS.includes(HERE) ? tests : refused);
let failed = 0;
await Promise.all(
  todo.map(async ([name, test]) => {
    const box = await Sandbox.make(parent, name, registry.url);
    const started = performance.now();
    let wrong: unknown;
    await test(box).catch((error) => {
      wrong = error;
    });
    const seconds = ((performance.now() - started) / 1000).toFixed(1);
    console.log(`${wrong ? 'FAILED' : 'ok'}  ${name}  (${seconds} s)`);
    if (wrong || process.env.WEBTTY_TRY_LOG) console.log(box.log.join('\n'));
    if (!wrong) return;
    failed++;
    console.log(wrong);
    await box.cleanUp();
  }),
);
registry.stop();
fs.rmSync(parent, { recursive: true, force: true, maxRetries: 5, retryDelay: 200 });
console.log(`webtty ${NEW} on ${HERE}: ${todo.length - failed} of ${todo.length} ok`);
process.exit(failed ? 1 : 0);
