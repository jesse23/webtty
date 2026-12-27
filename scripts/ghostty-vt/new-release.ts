// Finds a stable libghostty-vt release newer than the pinned one and reports it in one
// GitHub issue, with `fetch` injected so it runs on fakes in tests (service, ADR 077).

import { type FetchFn, RELEASES, REPO, releaseFile } from './release-fetch';

const API = 'https://api.github.com/repos';

/** What the check depends on. */
export interface NewReleaseDeps {
  fetch: FetchFn;
  /** The pinned version, as in `1.1.0`. */
  pinned: string;
  /** The repository the issue goes to, `owner/name`; without it nothing is written. */
  repository?: string;
  token?: string;
}

const parse = (version: string) => version.split('.').map(Number) as [number, number, number];

/** Orders two X.Y.Z versions: negative when `a` is the older one. */
export function compareVersions(a: string, b: string): number {
  const [x, y] = [parse(a), parse(b)];
  return x[0] - y[0] || x[1] - y[1] || x[2] - y[2];
}

/** The stable versions among git refs `refs/tags/vt-X.Y.Z`, newest first. */
export function stableVersions(refs: string[]): string[] {
  return refs
    .map((ref) => /^refs\/tags\/vt-(\d+\.\d+\.\d+)$/.exec(ref)?.[1])
    .filter((version) => version !== undefined)
    .sort((a, b) => compareVersions(b, a));
}

async function api<T>(path: string, deps: NewReleaseDeps, body?: unknown): Promise<T> {
  const headers: Record<string, string> = { accept: 'application/vnd.github+json' };
  if (deps.token) headers.authorization = `Bearer ${deps.token}`;
  const init = body ? { method: 'POST', headers, body: JSON.stringify(body) } : { headers };
  const res = await deps.fetch(`${API}/${path}`, init);
  if (!res.ok) throw new Error(`GitHub API ${path}: ${res.status}`);
  return (await res.json()) as T;
}

/** The newest stable release after the pin whose wasm can be downloaded, or null. */
export async function newerRelease(deps: NewReleaseDeps): Promise<string | null> {
  const refs = await api<{ ref: string }[]>(`${REPO}/git/matching-refs/tags/vt-`, deps);
  const stable = stableVersions(refs.map((r) => r.ref));
  // The pin is a stable release, so an empty list means the tags are named differently now
  if (!stable.length) throw new Error(`no vt-X.Y.Z tags in ${REPO}`);
  for (const version of stable) {
    if (compareVersions(version, deps.pinned) <= 0) return null;
    // The tag can be there before its files are
    const url = `${RELEASES}/${version}/${releaseFile(version)}`;
    const res = await deps.fetch(url, { method: 'HEAD' });
    if (res.ok) return version;
    if (res.status !== 404) throw new Error(`HEAD ${url}: ${res.status}`);
  }
  return null;
}

/**
 * Opens an issue for `version` unless one was opened before; a closed one counts, so
 * closing it skips that version. Returns its URL and whether it is new.
 */
export async function reportRelease(
  version: string,
  deps: NewReleaseDeps & { repository: string },
): Promise<{ url: string; created: boolean }> {
  const title = `Upgrade libghostty-vt to ${version}`;
  const creator = encodeURIComponent('github-actions[bot]');
  const issues = await api<{ title: string; html_url: string }[]>(
    `${deps.repository}/issues?state=all&per_page=100&creator=${creator}`,
    deps,
  );
  const known = issues.find((issue) => issue.title === title);
  if (known) return { url: known.html_url, created: false };
  const body = [
    `libghostty-vt ${version} is out; webtty pins ${deps.pinned}.`,
    '',
    `- Changes: https://github.com/${REPO}/compare/vt-${deps.pinned}...vt-${version}`,
    `- Security advisories: https://github.com/${REPO}/security/advisories`,
    `- To upgrade: \`bun scripts/update-ghostty-vt.ts --version ${version}\`, then the steps in ADR 077.`,
    '',
    'Close this issue to skip this version.',
  ].join('\n');
  const issue = await api<{ html_url: string }>(`${deps.repository}/issues`, deps, { title, body });
  return { url: issue.html_url, created: true };
}
