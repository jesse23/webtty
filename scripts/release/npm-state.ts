// What a registry has of webtty's packages (service, ADR 083).

import { createHash } from 'node:crypto';
import fs from 'node:fs';
import { MAIN_PACKAGE } from '../npm-packages/packages';
import { compareVersions, formatVersion, parseVersion, type Version } from './version';

export const REGISTRY = process.env.npm_config_registry ?? 'https://registry.npmjs.org/';

/** A version of a package that is there. */
export interface Published {
  integrity: string;
  /** The commit it was made from. */
  gitHead?: string;
}

interface Packument {
  'dist-tags'?: Record<string, string>;
  versions?: Record<string, { gitHead?: string; dist?: { integrity?: string } }>;
}

async function packument(name: string): Promise<Packument> {
  const url = new URL(name.replace('/', '%2f'), REGISTRY);
  // npm's registry may answer from a cache that is some minutes old
  const reply = await fetch(url, { headers: { 'cache-control': 'no-cache' } });
  // `webtty` has been there for long: that it is not is a fault of npm, and no answer
  if (reply.status === 404 && name !== MAIN_PACKAGE) return {};
  if (!reply.ok) throw new Error(`${url} answers with ${reply.status}`);
  return (await reply.json()) as Packument;
}

/** The version of the package that is there, or undefined. */
export async function published(name: string, version: string): Promise<Published | undefined> {
  const found = (await packument(name)).versions?.[version];
  // While npm works on a version it may have an entry with nothing in it
  return found?.dist?.integrity
    ? { integrity: found.dist.integrity, gitHead: found.gitHead }
    : undefined;
}

/** npm's tags of `webtty`. It always has a `latest`; an answer without one is an error. */
export async function mainTags(): Promise<Record<string, string> & { latest: string }> {
  const tags = (await packument(MAIN_PACKAGE))['dist-tags'] ?? {};
  const { latest } = tags;
  if (!parseVersion(latest ?? ''))
    throw new Error(`npm does not say what the latest ${MAIN_PACKAGE} is: ${latest}`);
  return { ...tags, latest };
}

/** Throws if npm's tag is on a newer version: nobody may be taken back to an older one. */
export async function checkNotBack(version: Version, npmTag: string): Promise<void> {
  const current = parseVersion((await mainTags())[npmTag] ?? '');
  if (current && compareVersions(version, current) < 0)
    throw new Error(
      `npm's ${npmTag} is ${formatVersion(current)} already, newer than ${formatVersion(version)}`,
    );
}

/** The checksum in the form that registries give. */
export function integrityOf(file: string): string {
  return `sha512-${createHash('sha512').update(fs.readFileSync(file)).digest('base64')}`;
}
