// Sets the git tag of a version and makes its GitHub release, with the packages as its files
// (entry, ADR 083).
//
//   bun scripts/release/tag.ts <version> <commit> <folder>
//
// It can run again: a tag on the same commit and a release with the same files are left alone.

import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { checkSums, SUMS } from '../npm-packages/checksums';
import { commitsSince, git, run, tagsBefore } from './git';
import { checkNotBack } from './npm-state';
import {
  CHANNELS,
  compareVersions,
  formatVersion,
  highest,
  parseVersion,
  releaseNotes,
} from './version';

// The message is for the one who releases; where it was thrown is not
process.on('uncaughtException', (error) => {
  console.error(error.message);
  process.exit(1);
});

const [text, commit, folder] = process.argv.slice(2);
const version = parseVersion(text ?? '');
if (!version || !commit || !folder) {
  console.error('usage: tag.ts <version> <commit> <folder>');
  process.exit(1);
}
const tag = `v${formatVersion(version)}`;

/** The release, if there is one; a draft is what is left of one that failed halfway. */
function release(): { isDraft: boolean } | undefined {
  try {
    return JSON.parse(run('gh', ['release', 'view', tag, '--json', 'isDraft']));
  } catch (error) {
    if ((error as Error).message.includes('release not found')) return undefined;
    throw error;
  }
}

checkSums(folder, process.env.WEBTTY_CHECKSUM);
// An old run that is started again would make the older release GitHub's latest
await checkNotBack(version, version.beta === undefined ? CHANNELS.main : CHANNELS.next);
// The tag is set here and not by the release: for a commit whose workflows are not those of the
// default branch, GitHub lets a workflow do the first, but not the second
const there = git('ls-remote', 'origin', `refs/tags/${tag}`).split('\t')[0];
if (there && there !== commit) throw new Error(`${tag} is on ${there}, and not on ${commit}`);
if (!there) git('push', 'origin', `${commit}:refs/tags/${tag}`);
console.log(`${tag} is on ${commit}`);

const work = fs.mkdtempSync(path.join(os.tmpdir(), 'webtty-release-'));
try {
  let found = release();
  if (found?.isDraft) {
    run('gh', ['release', 'delete', tag, '--yes']);
    found = undefined;
  }
  if (found) {
    run('gh', ['release', 'download', tag, '--pattern', SUMS, '--dir', work]);
    const same = fs.readFileSync(path.join(work, SUMS), 'utf8');
    if (same !== fs.readFileSync(path.join(folder, SUMS), 'utf8'))
      throw new Error(`the release ${tag} has other files`);
    console.log(`the release ${tag} is there already, with the same files`);
  } else {
    const before = tagsBefore(commit).filter(
      (v) =>
        compareVersions(v, version) < 0 && (version.beta !== undefined || v.beta === undefined),
    );
    const last = highest(before);
    const notes = path.join(work, 'notes.md');
    fs.writeFileSync(notes, releaseNotes(commitsSince(last && `v${formatVersion(last)}`, commit)));
    const files = fs.readdirSync(folder).filter((file) => file.endsWith('.tgz') || file === SUMS);
    run('gh', [
      ...['release', 'create', tag, '--verify-tag', '--title', tag, '--notes-file', notes],
      version.beta === undefined ? '--latest' : '--prerelease',
      ...files.map((file) => path.join(folder, file)),
    ]);
    console.log(`the release ${tag} is made`);
  }
} finally {
  fs.rmSync(work, { recursive: true, force: true });
}
