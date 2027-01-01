// The npm packages before they are packed: names, versions, files, and the lock against
// publishing (ADR 082). The programs are stand-ins.
import { afterAll, beforeAll, describe, expect, test } from 'bun:test';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { type Folder, versionMark, writeFolders } from './folders';
import {
  isVersion,
  MAIN_FILES,
  type PackageJson,
  packageOf,
  SYSTEM_FILES,
  SYSTEMS,
  type System,
} from './packages';

const VERSION = '3.0.0-beta.1';
const DIST_LICENSES = path.resolve(import.meta.dir, '../../dist/THIRD_PARTY_LICENSES');
let root: string;

/** Programs that say `version`, which also have it in their bytes. */
function programs(version: string): string {
  const folder = fs.mkdtempSync(path.join(root, 'programs-'));
  for (const system of SYSTEMS) {
    const text = `#!/bin/sh\necho '${version}'\nexit\n${versionMark(version)}`;
    fs.writeFileSync(path.join(folder, `webtty-${system}`), text, { mode: 0o755 });
  }
  return folder;
}

const read = (folder: string): PackageJson =>
  JSON.parse(fs.readFileSync(path.join(folder, 'package.json'), 'utf8'));

beforeAll(() => {
  root = fs.mkdtempSync(path.join(os.tmpdir(), 'webtty-packages-'));
});
afterAll(() => fs.rmSync(root, { recursive: true, force: true }));

test('a version is one that npm takes as it is', () => {
  for (const good of ['3.0.0', '3.10.2-beta.1', '3.0.0-ci.123', '0.0.0-development', '1.0.0-0a'])
    expect(isVersion(good)).toBe(true);
  for (const bad of [
    '',
    'v3.0.0',
    '3.0',
    '3.0.0-',
    '03.0.0',
    '3.0.0-beta.01',
    '3.0.0+x',
    '3.0.0\n',
  ])
    expect(isVersion(bad)).toBe(false);
});

// The page's licences are written by the build
describe.skipIf(!fs.existsSync(DIST_LICENSES))('the folders', () => {
  let folders: Folder[];
  beforeAll(() => {
    folders = writeFolders(VERSION, programs(VERSION), path.join(root, 'out'));
    // macOS looks at each new program before its first start, which takes long on a busy machine
  }, 30_000);

  test('the packages of the systems come first, and webtty last', () => {
    expect(folders.map(({ name }) => name)).toEqual([...SYSTEMS.map(packageOf), 'webtty']);
  });

  test('webtty is a launcher, and has no page that a server of version 2 would serve', () => {
    const { folder } = folders[SYSTEMS.length];
    const files = fs.readdirSync(folder, { recursive: true, withFileTypes: true });
    const names = files
      .filter((file) => file.isFile())
      .map((file) => path.relative(folder, path.join(file.parentPath, file.name)));
    expect(names.sort()).toEqual([...MAIN_FILES].sort());
    expect(fs.existsSync(path.join(folder, 'dist/client-browser.js'))).toBe(false);
    const { bin, optionalDependencies, os, cpu } = read(folder);
    expect(bin).toEqual({ webtty: 'bin/webtty' });
    expect(optionalDependencies).toEqual(
      Object.fromEntries(SYSTEMS.map((system) => [packageOf(system), VERSION])),
    );
    expect([os, cpu]).toEqual([
      ['darwin', 'linux'],
      ['arm64', 'x64'],
    ]);
    const launcher = path.join(folder, 'bin/webtty');
    expect(fs.statSync(launcher).mode & 0o777).toBe(0o755);
    expect(fs.readFileSync(launcher, 'utf8')).not.toContain('SYSTEM_PACKAGE');
  });

  test.each(SYSTEMS.map((system, i) => [system, i] as const))('%s', (system, i) => {
    const { folder } = folders[i];
    expect(fs.readdirSync(folder).sort()).toEqual([...SYSTEM_FILES].sort());
    const { os, cpu, bin } = read(folder);
    expect([...os, ...cpu].join('-')).toBe(system);
    expect(bin).toBeUndefined();
    expect(fs.statSync(path.join(folder, 'webtty')).mode & 0o777).toBe(0o755);
  });

  test('each has the version, licence and repository, and npm refuses to publish it', () => {
    for (const { name, folder } of folders) {
      const url = 'git+https://github.com/jesse23/webtty.git';
      expect(read(folder)).toMatchObject({ name, version: VERSION, license: 'MIT', private: true });
      expect(read(folder).repository.url).toBe(url);
    }
  });

  test('only those of a release have no lock, and they name their commit', () => {
    const made = writeFolders(VERSION, programs(VERSION), path.join(root, 'release'), 'a-commit');
    for (const { folder } of made) {
      expect(read(folder).private).toBeUndefined();
      expect(read(folder).gitHead).toBe('a-commit');
    }
  });
});

describe('a program of another version is refused', () => {
  test('by what it has in its bytes', () => {
    expect(() => writeFolders('3.0.0', programs(VERSION), path.join(root, 'no'))).toThrow(
      'is not of version 3.0.0',
    );
  });

  test('by what it says, where it can run', () => {
    const folder = programs(VERSION);
    const here = `${process.platform}-${process.arch}` as System;
    if (!SYSTEMS.includes(here)) return;
    const text = `#!/bin/sh\necho 2.0.0\nexit\n${versionMark(VERSION)}`;
    fs.writeFileSync(path.join(folder, `webtty-${here}`), text);
    expect(() => writeFolders(VERSION, folder, path.join(root, 'no2'))).toThrow('says 2.0.0');
  });
});
