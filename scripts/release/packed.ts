// The packed packages of one version, and whether npm has them (service, ADR 083).

import fs from 'node:fs';
import path from 'node:path';
import { checkSums } from '../npm-packages/checksums';
import { MAIN_PACKAGE, packageOf, SYSTEMS } from '../npm-packages/packages';
import { integrityOf, published } from './npm-state';
import { parseVersion, type Version } from './version';

export const SYSTEM_PACKAGES = SYSTEMS.map(packageOf);

/**
 * How long to wait for npm to show what it has taken. It says "a few minutes", and answers with
 * 404 until then.
 */
export const PATIENCE = Number(process.env.WEBTTY_NPM_PATIENCE ?? 30 * 60_000);

/** A fault that no waiting repairs. */
export class Final extends Error {}

export interface Packed {
  version: string;
  parsed: Version;
  fileOf(name: string): string;
  /** Whether npm has it, as this file. Throws if it has another one. */
  isThere(name: string): Promise<boolean>;
}

/** Reads the folder, and compares it with the checksum that the packing job has told. */
export function readPacked(given: string): Packed {
  checkSums(given, process.env.WEBTTY_CHECKSUM);
  // npm takes `folder/file.tgz` for a repository on GitHub
  const folder = path.resolve(given);
  const main = fs.readdirSync(folder).find((file) => /^webtty-\d.*\.tgz$/.test(file));
  const version = main?.slice('webtty-'.length, -'.tgz'.length) ?? '';
  const parsed = parseVersion(version);
  if (!parsed) throw new Error(`no webtty-<version>.tgz of a release in ${folder}`);
  const fileOf = (name: string) =>
    path.join(folder, `${name.replace('@', '').replace('/', '-')}-${version}.tgz`);
  const isThere = async (name: string) => {
    const found = await published(name, version);
    if (found && found.integrity !== integrityOf(fileOf(name)))
      throw new Final(
        `${name}@${version} is on npm already, and is another file. It is from commit ${found.gitHead}.`,
      );
    return found !== undefined;
  };
  return { version, parsed, fileOf, isThere };
}

/**
 * Asks until `done` says undefined, and throws with what it said last when the time is over. An
 * answer that npm should not give, as a 404 for `webtty`, may be right the next time.
 */
export async function waitFor(
  done: () => Promise<string | undefined>,
  patience = PATIENCE,
): Promise<void> {
  const start = Date.now();
  let told = '';
  for (;;) {
    const missing = await done().catch((error: Error) => {
      if (error instanceof Final) throw error;
      return error.message;
    });
    if (missing === undefined) return;
    const minutes = Math.round((Date.now() - start) / 60_000);
    if (Date.now() - start > patience) throw new Error(`${missing}, after ${minutes} minutes`);
    if (missing !== told) console.log(`waiting for npm: ${missing}`);
    told = missing;
    await Bun.sleep(Math.min(patience / 20, 10_000));
  }
}

/** Waits until npm shows the packages, as these files. */
export async function waitForPackages(packed: Packed, names: readonly string[]): Promise<void> {
  await waitFor(async () => {
    const there = await Promise.all(names.map(packed.isThere));
    const missing = names.filter((_, i) => !there[i]);
    return missing.length ? `not on npm yet: ${missing.join(', ')}` : undefined;
  });
  console.log(`on npm, the same files: ${names.join(', ')} ${packed.version}`);
}

export const ALL_PACKAGES = [...SYSTEM_PACKAGES, MAIN_PACKAGE];
