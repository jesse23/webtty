// Ghostty's stable releases on a fake `fetch` (test fake, ADR 064): the versioned wasm, its
// signature and SHA256SUMS, the tag's commit and the licence, each overridable, with every
// request recorded in order.

import type { FetchFn } from '../release-fetch';

const API = 'https://api.github.com/repos/ghostty-org/ghostty/';
const RAW = 'https://raw.githubusercontent.com/ghostty-org/ghostty/';

/** One release as the fake serves it. */
export interface FakeRelease {
  version: string;
  commit: string;
  wasm: Uint8Array<ArrayBuffer>;
  minisig: string;
  /** The SHA256SUMS text. */
  sums: string;
  license: string;
  commitDate: string;
  /** URLs answered with this status instead. */
  failing?: Record<string, number>;
}

/** A recorded request: its URL and the init the code passed. */
export interface FakeRequest {
  url: string;
  init?: RequestInit;
}

/** The folder of `version` on Ghostty's release host. */
export function releaseFolder(version: string): string {
  return `https://release.files.ghostty.org/libghostty-vt/${version}/`;
}

/** A fake `fetch` serving `release`, and the requests it saw. */
export function fakeReleaseFetch(release: FakeRelease): {
  fetch: FetchFn;
  requests: FakeRequest[];
} {
  const requests: FakeRequest[] = [];
  const folder = releaseFolder(release.version);
  const wasm = `${folder}ghostty-vt-${release.version}-small.wasm`;
  const routes: Record<string, () => Response> = {
    [wasm]: () => new Response(release.wasm),
    [`${wasm}.minisig`]: () => new Response(release.minisig),
    [`${folder}SHA256SUMS`]: () => new Response(release.sums),
    [`${API}commits/vt-${release.version}`]: () =>
      Response.json({
        sha: release.commit,
        commit: { committer: { date: release.commitDate } },
      }),
    [`${RAW}${release.commit}/LICENSE`]: () => new Response(release.license),
  };
  const fetch: FetchFn = async (url, init) => {
    requests.push({ url, init });
    const failed = release.failing?.[url];
    if (failed) return new Response('', { status: failed });
    return routes[url]?.() ?? new Response('', { status: 404 });
  };
  return { fetch, requests };
}
