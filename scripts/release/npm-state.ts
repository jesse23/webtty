// What a registry has of webtty's packages (service, ADR 083).

import { createHash } from 'node:crypto';
import fs from 'node:fs';

export const REGISTRY = process.env.npm_config_registry ?? 'https://registry.npmjs.org/';

/** A version of a package that is there. */
export interface Published {
  integrity: string;
  /** The commit it was made from. */
  gitHead?: string;
}

interface Packument {
  'dist-tags'?: Record<string, string>;
  versions?: Record<string, { gitHead?: string; dist: { integrity: string } }>;
}

async function packument(name: string): Promise<Packument> {
  const url = new URL(name.replace('/', '%2f'), REGISTRY);
  // npm's registry may answer from a cache that is some minutes old
  const reply = await fetch(url, { headers: { 'cache-control': 'no-cache' } });
  if (reply.status === 404) return {};
  if (!reply.ok) throw new Error(`${url} answers with ${reply.status}`);
  return (await reply.json()) as Packument;
}

/** The version of the package that is there, or undefined. */
export async function published(name: string, version: string): Promise<Published | undefined> {
  const found = (await packument(name)).versions?.[version];
  return found && { integrity: found.dist.integrity, gitHead: found.gitHead };
}

export async function distTags(name: string): Promise<Record<string, string>> {
  return (await packument(name))['dist-tags'] ?? {};
}

/** The checksum in the form that registries give. */
export function integrityOf(file: string): string {
  return `sha512-${createHash('sha512').update(fs.readFileSync(file)).digest('base64')}`;
}
