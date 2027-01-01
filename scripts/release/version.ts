// Which version comes next, from the tags and the commits since the last one (util, ADR 083).

/** The major of this tree. An older tag before it means that its first release is still to come. */
export const MAJOR = 3;

/** The branches that release, and npm's tag for what comes from each. */
export const CHANNELS = { main: 'latest', next: 'next' } as const;
export type Branch = keyof typeof CHANNELS;

export interface Version {
  major: number;
  minor: number;
  patch: number;
  /** The number of a beta, or undefined for a release for all. */
  beta?: number;
}

export interface Commit {
  hash: string;
  subject: string;
  body: string;
}

type Bump = 'major' | 'minor' | 'patch';

const VERSION = /^v?(\d+)\.(\d+)\.(\d+)(?:-beta\.(\d+))?$/;

/** Reads `3.0.1`, `v3.0.1` or `3.0.0-beta.2`; any other form is none of a release. */
export function parseVersion(text: string): Version | undefined {
  const parts = VERSION.exec(text)?.slice(1);
  if (!parts) return undefined;
  const [major, minor, patch] = parts.slice(0, 3).map(Number);
  return { major, minor, patch, ...(parts[3] === undefined ? {} : { beta: Number(parts[3]) }) };
}

export function formatVersion({ major, minor, patch, beta }: Version): string {
  return `${major}.${minor}.${patch}${beta === undefined ? '' : `-beta.${beta}`}`;
}

/** Negative if `a` is before `b`. A beta is before its release. */
export function compareVersions(a: Version, b: Version): number {
  const last = (v: Version) => v.beta ?? Number.POSITIVE_INFINITY;
  const difference = a.major - b.major || a.minor - b.minor || a.patch - b.patch;
  return difference || (last(a) === last(b) ? 0 : last(a) - last(b));
}

export function highest(versions: readonly Version[]): Version | undefined {
  return [...versions].sort(compareVersions).at(-1);
}

const HEADER = /^(\w+)(?:\([^)]*\))?(!)?: /;

/** What one commit asks for: `feat!:` or a line `BREAKING CHANGE:`, `feat:`, or a repair. */
export function bumpOf({ subject, body }: Commit): Bump | undefined {
  const [, type, breaking] = HEADER.exec(subject) ?? [];
  if (breaking || /^BREAKING[ -]CHANGE: /m.test(body)) return 'major';
  if (type === 'feat') return 'minor';
  return type === 'fix' || type === 'perf' || type === 'revert' ? 'patch' : undefined;
}

export function bumpOfAll(commits: readonly Commit[]): Bump | undefined {
  const bumps = new Set(commits.map(bumpOf));
  return (['major', 'minor', 'patch'] as const).find((bump) => bumps.has(bump));
}

function raise({ major, minor, patch }: Version, bump: Bump): Version {
  if (bump === 'major') return { major: major + 1, minor: 0, patch: 0 };
  if (bump === 'minor') return { major, minor: minor + 1, patch: 0 };
  return { major, minor, patch: patch + 1 };
}

/**
 * The next version, or undefined if the commits ask for none.
 *
 * `main` goes by the commits since the last release for all. `next` gives a beta of what that
 * would be, whatever the commits are, as somebody asked for it. Before the first release of this
 * major both mean that one: nobody has to word a commit in a certain way for it.
 */
export function nextVersion(
  branch: Branch,
  tags: readonly Version[],
  commits: readonly Commit[],
  skipped: readonly Version[] = [],
): Version | undefined {
  const taken = [...tags, ...skipped];
  const last = highest(tags.filter((tag) => tag.beta === undefined));
  const bump = bumpOfAll(commits);
  let target: Version | undefined;
  if (!last || last.major < MAJOR) target = { major: MAJOR, minor: 0, patch: 0 };
  else if (bump) target = raise(last, bump);
  else if (branch === 'next') target = raise(last, 'patch');
  if (!target) return undefined;
  const same = (a: Version, b: Version) => compareVersions(a, b) === 0;
  if (branch === 'main') {
    while (taken.some((version) => same(version, target as Version)))
      target = raise(target, 'patch');
    return target;
  }
  const betas = taken.filter(
    (v) => v.beta !== undefined && same({ ...v, beta: undefined }, target),
  );
  return { ...target, beta: Math.max(0, ...betas.map((v) => v.beta ?? 0)) + 1 };
}

/** The text of the GitHub release. */
export function releaseNotes(commits: readonly Commit[]): string {
  const sections: [string, (commit: Commit) => boolean][] = [
    ['Breaking changes', (commit) => bumpOf(commit) === 'major'],
    ['Features', (commit) => bumpOf(commit) === 'minor'],
    ['Fixes', (commit) => bumpOf(commit) === 'patch'],
    ['Other changes', (commit) => bumpOf(commit) === undefined],
  ];
  return sections
    .map(([title, belongs]) => [title, commits.filter(belongs)] as const)
    .filter(([, found]) => found.length)
    .map(([title, found]) => {
      const lines = found.map(({ subject, hash }) => `- ${subject} (${hash.slice(0, 7)})`);
      return `## ${title}\n\n${lines.join('\n')}\n`;
    })
    .join('\n');
}
