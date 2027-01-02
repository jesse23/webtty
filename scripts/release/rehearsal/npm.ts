// A npm registry on this machine that takes packages, as npm's does (service, ADR 083). What it
// has not, it asks `upstream` for, if there is one.

import { createHash } from 'node:crypto';

interface Packument {
  name: string;
  'dist-tags': Record<string, string>;
  versions: Record<string, { dist: { integrity: string; tarball: string }; gitHead?: string }>;
  _attachments?: Record<string, { data: string }>;
}

/** What goes wrong with the next upload of a package: refused, or taken with no answer. */
export type Fault = 'refused' | 'answer lost';

export interface Npm {
  url: string;
  faults: Map<string, Fault>;
  /** Called with a package that it has just taken, to change what it says from then on. */
  after?: (found: Packument) => void;
  /**
   * For how many milliseconds it does not show what it has taken, as npm does. A system package
   * shows a version then that nobody has published.
   */
  slow: number;
  /** What it says to the next question for a package, such as a 404 that is not true. */
  wrong: Map<string, Response>;
  /** The uploads that it took, in their order. */
  uploads: string[];
  packument(name: string): Promise<Packument>;
  stop(): void;
}

export function startNpm(upstream?: string): Npm {
  const packages = new Map<string, Packument>();
  const tarballs = new Map<string, Uint8Array<ArrayBuffer>>();
  const faults = new Map<string, Fault>();
  const uploads: string[] = [];
  /** What was there before the last upload of a package, and when that was. */
  const before = new Map<string, { shown: Packument; since: number }>();

  const packument = async (name: string): Promise<Packument> => {
    const there = packages.get(name);
    if (there) return there;
    const reply = upstream ? await fetch(`${upstream}/${name.replace('/', '%2f')}`) : undefined;
    const found: Packument = reply?.ok
      ? ((await reply.json()) as Packument)
      : { name, 'dist-tags': {}, versions: {} };
    packages.set(name, found);
    return found;
  };

  const upload = async (name: string, sent: Packument): Promise<Response> => {
    const has = await packument(name);
    const [[file, { data }]] = Object.entries(sent._attachments ?? {});
    const [[version, manifest]] = Object.entries(sent.versions);
    const id = `${name}@${version}`;
    if (has.versions[version])
      return Response.json({ error: `cannot publish over ${id}` }, { status: 403 });
    const fault = faults.get(name);
    faults.delete(name);
    if (fault === 'refused') return Response.json({ error: 'a fault' }, { status: 400 });
    const shown = structuredClone(has);
    if (name !== 'webtty') {
      shown['dist-tags'].latest = '0.0.0-stage';
      shown.versions['0.0.0-stage'] = {} as Packument['versions'][string];
    }
    before.set(name, { shown, since: Date.now() });
    const bytes = new Uint8Array(Buffer.from(data, 'base64'));
    const integrity = `sha512-${createHash('sha512').update(bytes).digest('base64')}`;
    const at = `${name}/-/${file.split('/').at(-1)}`;
    tarballs.set(at, bytes);
    has.versions[version] = { ...manifest, dist: { integrity, tarball: url + at } };
    Object.assign(has['dist-tags'], sent['dist-tags']);
    // The first version of a package is its latest, whatever tag it came with
    has['dist-tags'].latest ??= version;
    uploads.push(id);
    npm.after?.(has);
    if (fault === 'answer lost') return Response.json({ error: 'a fault' }, { status: 400 });
    return Response.json({ ok: true }, { status: 201 });
  };

  const server = Bun.serve({
    port: 0,
    hostname: '127.0.0.1',
    idleTimeout: 120,
    fetch: async (request) => {
      const at = decodeURIComponent(new URL(request.url).pathname.slice(1));
      const [, name, tag] = /^-\/package\/(.+)\/dist-tags\/(.+)$/.exec(at) ?? [];
      if (name && request.method === 'PUT') {
        (await packument(name))['dist-tags'][tag] = (await request.json()) as string;
        return Response.json({ ok: true });
      }
      if (request.method === 'PUT') {
        const sent = (await request.json()) as Packument;
        if (Object.keys(sent._attachments ?? {}).length) return upload(at, sent);
        // `npm deprecate` sends all that it got, with its text in some versions
        packages.set(sent.name, sent);
        return Response.json({ ok: true });
      }
      if (request.method !== 'GET') return new Response('not here', { status: 404 });
      const tarball = tarballs.get(at);
      if (tarball) return new Response(tarball);
      if (upstream && at.includes('/-/')) {
        const there = await fetch(`${upstream}/${at}`);
        return new Response(there.body, { status: there.status });
      }
      const tags = /^-\/package\/(.+)\/dist-tags$/.exec(at)?.[1];
      if (tags) return Response.json((await packument(tags))['dist-tags']);
      if (at.startsWith('-/')) return new Response('not here', { status: 404 });
      const wrong = npm.wrong.get(at);
      npm.wrong.delete(at);
      if (wrong) return wrong;
      const old = before.get(at);
      const hides = old && Date.now() - old.since < npm.slow;
      // What it has shown once, it does not hide again
      if (!hides) before.delete(at);
      const found = hides ? old.shown : await packument(at);
      if (Object.keys(found.versions).length) return Response.json(found);
      return Response.json({ error: 'not found' }, { status: 404 });
    },
  });
  const url = `http://127.0.0.1:${server.port}/`;
  const npm: Npm = {
    ...{ url, faults, uploads, packument, wrong: new Map(), slow: 0 },
    stop: () => void server.stop(true),
  };
  return npm;
}
