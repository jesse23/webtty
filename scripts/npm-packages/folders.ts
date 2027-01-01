// Writes the folders that the npm packages are packed from (service, ADR 082). The programs are
// taken as they are: nothing is built here.

import { spawnSync } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import {
  type About,
  isVersion,
  LAUNCHER,
  MAIN_PACKAGE,
  mainPackage,
  PROGRAM,
  packageOf,
  SYSTEM_PACKAGE,
  SYSTEMS,
  type System,
  systemPackage,
  systemReadme,
} from './packages';

const ROOT = path.resolve(import.meta.dirname, '../..');

/** What a program has in its bytes, so that it can be checked on any system (assets.c). */
export const versionMark = (version: string): string => `webtty-version=${version}\0`;

export interface Folder {
  name: string;
  folder: string;
}

/** The licences of all that is in the program: its own parts, then the page's. */
function thirdPartyLicenses(): string {
  const files = ['native/webtty/LICENSES.txt', 'dist/THIRD_PARTY_LICENSES'];
  return files.map((file) => fs.readFileSync(path.join(ROOT, file), 'utf8').trimEnd()).join('\n\n');
}

/** Throws unless `program` is of `version`; asks it, too, where it can run. */
export function checkProgram(program: string, system: System, version: string): void {
  if (!fs.readFileSync(program).includes(versionMark(version)))
    throw new Error(`${program} is not of version ${version}`);
  if (system !== `${process.platform}-${process.arch}`) return;
  const { stdout, error } = spawnSync(program, ['--version'], { encoding: 'utf8' });
  if (stdout?.trim() !== version)
    throw new Error(`${program} --version says ${stdout?.trim() ?? error}, not ${version}`);
}

/**
 * Writes one folder per package into `out`, the system packages first and `webtty` last, in the
 * order they have to be published in. `programs` has `webtty-<system>` for each system. Only with
 * `commit`, the one they are made from, can they be published.
 */
export function writeFolders(
  version: string,
  programs: string,
  out: string,
  commit?: string,
): Folder[] {
  if (!isVersion(version)) throw new Error(`not a version: ${version}`);
  const fileOf = (system: System) => path.join(programs, `webtty-${system}`);
  for (const system of SYSTEMS) checkProgram(fileOf(system), system, version);
  const about: About = JSON.parse(fs.readFileSync(path.join(ROOT, 'package.json'), 'utf8'));
  const write = (name: string, files: Record<string, string>): Folder => {
    const folder = path.join(out, name.replace('/', '-').replace('@', ''));
    for (const [file, text] of Object.entries(files)) {
      fs.mkdirSync(path.dirname(path.join(folder, file)), { recursive: true });
      fs.writeFileSync(path.join(folder, file), text);
    }
    fs.copyFileSync(path.join(ROOT, 'LICENSE'), path.join(folder, 'LICENSE'));
    return { name, folder };
  };
  const json = (value: object) => `${JSON.stringify(value, null, 2)}\n`;

  const licenses = thirdPartyLicenses();
  const folders = SYSTEMS.map((system) => {
    const made = write(packageOf(system), {
      'package.json': json(systemPackage(about, version, system, commit)),
      'README.md': systemReadme(system),
      THIRD_PARTY_LICENSES: licenses,
    });
    fs.copyFileSync(fileOf(system), path.join(made.folder, PROGRAM));
    fs.chmodSync(path.join(made.folder, PROGRAM), 0o755);
    return made;
  });
  const launcher = fs.readFileSync(path.join(import.meta.dirname, 'launcher.sh'), 'utf8');
  const main = write(MAIN_PACKAGE, {
    'package.json': json(mainPackage(about, version, commit)),
    'README.md': fs.readFileSync(path.join(ROOT, 'README.md'), 'utf8'),
    [LAUNCHER]: launcher.replaceAll('SYSTEM_PACKAGE', SYSTEM_PACKAGE),
  });
  fs.chmodSync(path.join(main.folder, LAUNCHER), 0o755);
  return [...folders, main];
}
