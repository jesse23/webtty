// A npm registry on this machine that has the packages of a folder and passes on the rest to
// npm's (service, ADR 082). It is for install tests: nothing can be published to it.

import { createHash } from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';

const UPSTREAM = 'https://registry.npmjs.org';

interface Manifest {
  name: string;
  version: string;
}

interface Packument {
  name: string;
  'dist-tags': Record<string, string>;
  versions: Record<string, object>;
}

export interface Registry {
  url: string;
  stop(): void;
}

async function manifestOf(tarball: Uint8Array): Promise<Manifest> {
  const file = (await new Bun.Archive(tarball).files()).get('package/package.json');
  if (!file) throw new Error('a package without package.json');
  return JSON.parse(await file.text());
}

/**
 * Serves the `.tgz` files of `folder`; they are the `latest` of their packages. A package that
 * npm has too, such as `webtty`, has the versions of both.
 */
export async function startRegistry(folder: string, upstream = UPSTREAM): Promise<Registry> {
  const tarballs = new Map<string, Uint8Array<ArrayBuffer>>();
  const own = new Map<string, Manifest & { dist: { integrity: string; tarball: string } }>();

  const packument = async (name: string): Promise<Response> => {
    const there = await fetch(`${upstream}/${name.replace('/', '%2f')}`);
    const mine = own.get(name);
    if (!mine) return new Response(there.body, { status: there.status });
    const all: Packument = there.ok
      ? ((await there.json()) as Packument)
      : { name, 'dist-tags': {}, versions: {} };
    all.versions[mine.version] = mine;
    all['dist-tags'].latest = mine.version;
    return Response.json(all);
  };

  const server = Bun.serve({
    port: 0,
    hostname: '127.0.0.1',
    idleTimeout: 120,
    fetch: async (request) => {
      if (request.method !== 'GET') return new Response('read only', { status: 405 });
      const at = decodeURIComponent(new URL(request.url).pathname.slice(1));
      const tarball = tarballs.get(at);
      if (tarball) return new Response(tarball);
      if (!at.includes('/-/')) return packument(at);
      const there = await fetch(`${upstream}/${at}`);
      return new Response(there.body, { status: there.status });
    },
  });
  const url = `http://127.0.0.1:${server.port}/`;

  for (const file of fs.readdirSync(folder).filter((name) => name.endsWith('.tgz'))) {
    const bytes = new Uint8Array(fs.readFileSync(path.join(folder, file)));
    const manifest = await manifestOf(bytes);
    const at = `${manifest.name}/-/${file}`;
    const integrity = `sha512-${createHash('sha512').update(bytes).digest('base64')}`;
    tarballs.set(at, bytes);
    own.set(manifest.name, { ...manifest, dist: { integrity, tarball: url + at } });
  }
  return { url, stop: () => void server.stop(true) };
}
