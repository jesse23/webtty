// What the release asks git (service, ADR 083).

import { spawnSync } from 'node:child_process';
import { type Commit, compareVersions, parseVersion, type Version } from './version';

/** Runs a command and returns what it prints; throws with its errors if it fails. */
export function run(command: string, args: string[]): string {
  const done = spawnSync(command, args, { encoding: 'utf8', maxBuffer: 1 << 28 });
  if (done.status === 0) return done.stdout.trim();
  throw new Error(`${command} ${args.join(' ')}\n${done.error?.message ?? done.stderr.trim()}`);
}

export const git = (...args: string[]): string => run('git', args);

const versionsIn = (list: string): Version[] =>
  list
    .split('\n')
    .map(parseVersion)
    .filter((version) => version !== undefined)
    .sort(compareVersions);

/** Every release there is. */
export const allTags = (): Version[] => versionsIn(git('tag'));
/** The releases that `commit` comes after, or is. */
export const tagsBefore = (commit: string): Version[] => versionsIn(git('tag', '--merged', commit));

/** The commit of a tag, or undefined. */
export function commitOf(tag: string): string | undefined {
  try {
    return git('rev-parse', '--verify', '--quiet', `refs/tags/${tag}^{commit}`);
  } catch {
    return undefined;
  }
}

/** The commits after `tag`, or all of them, the newest first. */
export function commitsSince(tag: string | undefined, commit: string): Commit[] {
  const range = tag ? `${tag}..${commit}` : commit;
  return git('log', '--format=%H%x00%s%x00%b%x01', range)
    .split('\x01')
    .map((entry) => entry.trim().split('\0'))
    .filter((parts) => parts.length === 3)
    .map(([hash, subject, body]) => ({ hash, subject, body }));
}
