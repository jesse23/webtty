// Fetches a libghostty-vt pin from Ghostty's stable releases and verifies it, with `fetch`
// injected so it runs on fakes in tests (service, ADR 041, ADR 059, ADR 077).
//
// A release X.Y.Z is the git tag `vt-X.Y.Z` and a folder at release.files.ghostty.org with
// the signed wasm and SHA256SUMS. The wasm reports its own version, and the signature by
// Ghostty's release key (PACKAGING.md) covers the versioned file name, so an older signed
// build cannot stand in for the one asked for.

import { inspectWasm } from './inspect-wasm';
import { sha256, verifyMinisign } from './minisign';
import {
  GHOSTTY_MINISIGN_PUBKEY,
  LICENSE_NOTE,
  type PinnedRelease,
  type Sidecar,
  WASM_FILE,
} from './sidecar';

/** Ghostty's GitHub repository, for the API and raw file URLs. */
export const REPO = 'ghostty-org/ghostty';
/** The host of Ghostty's release files. */
export const RELEASES = 'https://release.files.ghostty.org/libghostty-vt';

/** The part of `fetch` the release fetch uses, so a fake needs no more. */
export type FetchFn = (url: string, init?: RequestInit) => Promise<Response>;

/** What fetching a pin depends on; production defaults come from `releaseFetchDeps()`. */
export interface ReleaseFetchDeps {
  fetch: FetchFn;
  /** A GitHub token for the API's rate limit, if one is set. */
  token?: string;
  /** The key the signature must verify against. */
  publicKey: string;
  now(): Date;
}

/** The real network, the token from GITHUB_TOKEN or GH_TOKEN, and Ghostty's release key. */
export function releaseFetchDeps(overrides: Partial<ReleaseFetchDeps> = {}): ReleaseFetchDeps {
  return {
    fetch: (url, init) => fetch(url, init),
    token: process.env.GITHUB_TOKEN ?? process.env.GH_TOKEN,
    publicKey: GHOSTTY_MINISIGN_PUBKEY,
    now: () => new Date(),
    ...overrides,
  };
}

/** The release's name for the ReleaseSmall wasm of `version`. */
export function releaseFile(version: string): string {
  return `ghostty-vt-${version}-small.wasm`;
}

async function get(url: string, deps: ReleaseFetchDeps): Promise<Uint8Array<ArrayBuffer>> {
  const res = await deps.fetch(url, { redirect: 'follow' });
  if (!res.ok) throw new Error(`GET ${url}: ${res.status}`);
  return new Uint8Array(await res.arrayBuffer());
}

async function gh<T>(apiPath: string, deps: ReleaseFetchDeps): Promise<T> {
  const headers: Record<string, string> = { accept: 'application/vnd.github+json' };
  if (deps.token) headers.authorization = `Bearer ${deps.token}`;
  const res = await deps.fetch(`https://api.github.com/repos/${REPO}/${apiPath}`, { headers });
  if (!res.ok) throw new Error(`GitHub API ${apiPath}: ${res.status}`);
  return (await res.json()) as T;
}

/**
 * Fetches the wasm of the stable release `version`, checks it against the release's
 * SHA256SUMS, its signature and its build info, and returns the pin with its sidecar.
 *
 * @throws If `version` is not X.Y.Z or any check fails.
 */
export async function fetchRelease(
  version: string,
  deps: ReleaseFetchDeps,
): Promise<PinnedRelease> {
  if (!/^\d+\.\d+\.\d+$/.test(version)) throw new Error('--version needs a release, as in 1.1.0');
  const file = releaseFile(version);
  const url = `${RELEASES}/${version}/${file}`;
  const bytes = await get(url, deps);
  const hash = sha256(bytes);
  const minisig = new TextDecoder().decode(await get(`${url}.minisig`, deps));
  const sums = new TextDecoder().decode(await get(`${RELEASES}/${version}/SHA256SUMS`, deps));
  if (
    !sums.split('\n').some(
      (line) =>
        line
          .split(/\s+\*?/)
          .join(' ')
          .trim() === `${hash} ${file}`,
    )
  )
    throw new Error(`SHA256SUMS has no ${hash} for ${file}`);

  const sig = verifyMinisign(bytes, minisig, deps.publicKey);
  if (sig.file !== file) throw new Error(`signature is for ${sig.file}, not ${file}`);
  const wasm = await inspectWasm(bytes);
  if (wasm.buildInfo.optimize !== 'ReleaseSmall') {
    throw new Error(`${file} is ${wasm.buildInfo.optimize}, not ReleaseSmall`);
  }
  if (wasm.buildInfo.version !== version) {
    throw new Error(`${file} reports version ${wasm.buildInfo.version}`);
  }

  // The commits API follows an annotated tag to its commit
  const { sha: commit, commit: info } = await gh<{
    sha: string;
    commit: { committer: { date: string } };
  }>(`commits/vt-${version}`, deps);
  const license = await get(`https://raw.githubusercontent.com/${REPO}/${commit}/LICENSE`, deps);

  const sidecar: Sidecar = {
    repo: `https://github.com/${REPO}`,
    version,
    commit,
    commitDate: info.committer.date,
    url,
    file: WASM_FILE,
    signedFile: file,
    variant: 'ReleaseSmall',
    size: bytes.byteLength,
    sha256: hash,
    minisig: `${WASM_FILE}.minisig`,
    minisigSource: `${url}.minisig`,
    publicKey: deps.publicKey,
    signature: {
      keyId: sig.keyId,
      algorithm: sig.algorithm,
      trustedComment: sig.trustedComment,
      signedAt: sig.timestamp ? new Date(sig.timestamp * 1000).toISOString() : undefined,
    },
    verifiedAt: deps.now().toISOString(),
    license: LICENSE_NOTE,
    wasm,
  };
  return { bytes, minisig, license, sidecar };
}
