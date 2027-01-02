// The first step of a release: what there is to do (entry, ADR 083).
//
//   bun scripts/release/plan.ts main|next [--tag v3.0.0] [--skip 3.0.0-beta.1] [--major 3.0.0]
//
// It changes nothing. It prints `action=release|finish|none`, and for the first two the version,
// its tag, its commit and npm's tag for it. `finish` is for a version that has its git tag, but
// whose `webtty` is not on npm: its files are at the GitHub release, and nothing is built.
// `--tag` asks for that; `--skip` gives up versions that were begun, with commas between them.
// `--major` has to name a version that takes everybody from one major to the next; without it,
// nothing is released.

import fs from 'node:fs';
import { parseArgs } from 'node:util';
import { MAIN_PACKAGE, packageOf, SYSTEMS } from '../npm-packages/packages';
import { allTags, commitOf, commitsSince, git, run, tagsBefore } from './git';
import { checkNotBack, mainTags, published } from './npm-state';
import {
  type Branch,
  CHANNELS,
  compareVersions,
  formatVersion,
  highest,
  MAJOR,
  nextVersion,
  parseVersion,
  type Version,
} from './version';

interface Plan {
  action: 'release' | 'finish' | 'none';
  version?: string;
  tag?: string;
  commit?: string;
  npm_tag?: string;
}

const npmTagOf = ({ beta }: Version) => (beta === undefined ? CHANNELS.main : CHANNELS.next);

function planFor(action: 'release' | 'finish', version: Version, commit: string): Plan {
  const text = formatVersion(version);
  return { action, version: text, tag: `v${text}`, commit, npm_tag: npmTagOf(version) };
}

/**
 * Stops if the version would take everybody to a new major and nobody asked for just that: a pull
 * request that is merged into `main` by mistake must not do it. `input` is what to ask with.
 */
async function checkMajor(version: Version, input: string): Promise<void> {
  if (version.beta !== undefined) return;
  const { latest } = await mainTags();
  if (version.major <= (parseVersion(latest)?.major ?? 0)) return;
  throw new Error(
    `${formatVersion(version)} is a new major version, and npm's latest is ${latest}.\n` +
      'Nothing is published. To release it to everybody:\n' +
      `  gh workflow run release.yml --ref main ${input}`,
  );
}

/**
 * Stops if a package of the version is there already. To build it again would give other files,
 * also from the same commit; the run that began it has the right ones.
 */
async function checkNotBegun(version: string, skipped: readonly string[]): Promise<void> {
  for (const name of SYSTEMS.map(packageOf)) {
    const found = await published(name, version);
    if (!found) continue;
    throw new Error(
      `${name}@${version} is on npm already, from commit ${found.gitHead}. To finish it:\n` +
        `  gh run list --workflow release.yml --commit ${found.gitHead}\n` +
        '  gh run rerun <id> --failed\n' +
        `Or give it up and take the next number: start the release with -f skip=${[...skipped, version].join(',')}`,
    );
  }
}

/** To finish a version needs the files of its GitHub release. */
function checkRelease(tag: string, commit: string): void {
  try {
    run('gh', ['release', 'view', tag, '--json', 'tagName']);
  } catch (error) {
    throw new Error(
      `${tag} has no GitHub release to take the files from. The run that began it has them:\n` +
        `  gh run list --workflow release.yml --commit ${commit}\n` +
        `  gh run rerun <id> --failed\n${(error as Error).message}`,
    );
  }
}

async function finish(version: Version): Promise<Plan> {
  const tag = `v${formatVersion(version)}`;
  const commit = commitOf(tag);
  if (!commit) throw new Error(`there is no tag ${tag}`);
  await checkNotBack(version, npmTagOf(version));
  checkRelease(tag, commit);
  return planFor('finish', version, commit);
}

interface Inputs {
  tag?: string;
  skip?: string;
  major?: string;
}

async function makePlan(branch: string, { tag, skip, major }: Inputs): Promise<Plan> {
  if (!Object.hasOwn(CHANNELS, branch)) throw new Error(`no releases from the branch ${branch}`);
  if (major && branch !== 'main') throw new Error('a new major version comes from main only');
  if (tag) {
    const version = parseVersion(tag);
    if (!version || version.major < MAJOR) throw new Error(`not a tag of version ${MAJOR}: ${tag}`);
    return finish(version);
  }
  const given = skip?.split(',') ?? [];
  const skipped = given.map((text) => {
    const version = parseVersion(text);
    if (!version) throw new Error(`not a version: ${text}`);
    return version;
  });

  const head = git('rev-parse', 'HEAD');
  const before = tagsBefore(head);
  const isFor = (v: Version) => (branch === 'main') === (v.beta === undefined);
  const last = highest(before.filter((v) => v.major >= MAJOR && isFor(v)));
  if (last && !skipped.some((version) => compareVersions(last, version) === 0)) {
    const text = formatVersion(last);
    const here = commitOf(`v${text}`) === head;
    if (!(await published(MAIN_PACKAGE, text))) {
      // What came after it may be there because it is broken: only its own commit finishes it
      if (!here)
        throw new Error(
          `${text} has its tag, but is not on npm, and this is a later commit. Nothing is published.\n` +
            'If it was published just now, npm shows it in some minutes: then start this run again.\n' +
            `To finish it:  gh workflow run release.yml --ref ${branch} -f tag=v${text}\n` +
            `To give it up: gh workflow run release.yml --ref ${branch} -f skip=${text}`,
        );
      await checkMajor(last, `-f tag=v${text}`);
      return finish(last);
    }
    if (here) {
      console.error(`this commit is ${text} already`);
      return { action: 'none' };
    }
  }

  const stable = highest(before.filter((v) => v.beta === undefined));
  const commits = commitsSince(stable && `v${formatVersion(stable)}`, head);
  // Betas are counted on all branches, so that no number comes twice
  const all = allTags();
  const known = [...before, ...all.filter((v) => v.beta !== undefined)];
  const version = nextVersion(branch as Branch, known, commits, skipped);
  if (!version) {
    console.error(`no commit since ${stable && formatVersion(stable)} asks for a release`);
    return { action: 'none' };
  }
  const newer = all.find((v) => v.beta === undefined && compareVersions(v, version) >= 0);
  if (newer)
    throw new Error(
      `${formatVersion(newer)} is out, and ${formatVersion(version)} would be older. Merge main into ${branch} first.`,
    );
  const text = formatVersion(version);
  await checkNotBack(version, npmTagOf(version));
  await checkNotBegun(text, given);
  if (!major) await checkMajor(version, `-f major=${text}${skip ? ` -f skip=${skip}` : ''}`);
  else if (major !== text) throw new Error(`the next version is ${text}, and not ${major}`);
  return planFor('release', version, head);
}

const { values, positionals } = parseArgs({
  allowPositionals: true,
  options: { tag: { type: 'string' }, skip: { type: 'string' }, major: { type: 'string' } },
});
try {
  // Left empty in the form, an input is an empty text
  // GitHub gives the whole name, so that a tag that is called `next` is none of the branches
  const plan = await makePlan((positionals[0] ?? '').replace(/^refs\/heads\//, ''), {
    tag: values.tag || undefined,
    skip: values.skip || undefined,
    major: values.major || undefined,
  });
  const lines = Object.entries(plan).map(([key, value]) => `${key}=${value}\n`);
  process.stdout.write(lines.join(''));
  if (process.env.GITHUB_OUTPUT) fs.appendFileSync(process.env.GITHUB_OUTPUT, lines.join(''));
} catch (error) {
  console.error((error as Error).message);
  process.exit(1);
}
