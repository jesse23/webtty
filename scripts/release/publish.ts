// Publishes the packed packages to npm (entry, ADR 083).
//
//   bun scripts/release/publish.ts systems <folder> <npm tag>   the packages of the systems
//   bun scripts/release/publish.ts webtty <folder> <npm tag>    `webtty`, if all of those are there
//
// It can run again at any time: what is there already is left alone if it is the same file, and
// with another one nothing at all is published. `WEBTTY_CHECKSUM` is what the packing job said.

import { spawnSync } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import { checkSums } from '../npm-packages/checksums';
import { MAIN_PACKAGE, packageOf, SYSTEMS } from '../npm-packages/packages';
import { distTags, integrityOf, published } from './npm-state';
import { compareVersions, parseVersion } from './version';

/** How long npm may take to show a package that it has accepted. */
const PATIENCE = Number(process.env.WEBTTY_NPM_PATIENCE ?? 300_000);

// The message is for the one who releases; where it was thrown is not
process.on('uncaughtException', (error) => {
  console.error(error.message);
  process.exit(1);
});

const [what, given, npmTag] = process.argv.slice(2);
if (!(what === 'systems' || what === 'webtty') || !given || !npmTag) {
  console.error('usage: publish.ts systems|webtty <folder> <npm tag>');
  process.exit(1);
}

// npm takes `folder/file.tgz` for a repository on GitHub
const folder = path.resolve(given);
const main = fs.readdirSync(folder).find((file) => /^webtty-\d.*\.tgz$/.test(file));
if (!main) throw new Error(`no webtty-<version>.tgz in ${folder}`);
const version = main.slice('webtty-'.length, -'.tgz'.length);
const fileOf = (name: string) =>
  path.join(folder, `${name.replace('@', '').replace('/', '-')}-${version}.tgz`);

/** Whether it is there, as this file. Throws if it is another one. */
async function isThere(name: string): Promise<boolean> {
  const found = await published(name, version);
  if (found && found.integrity !== integrityOf(fileOf(name)))
    throw new Error(
      `${name}@${version} is on npm already, and is another file. It is from commit ${found.gitHead}.`,
    );
  return found !== undefined;
}

async function publish(name: string): Promise<void> {
  if (await isThere(name)) {
    console.log(`${name}@${version} is there already, the same file`);
    return;
  }
  const args = ['publish', fileOf(name), '--tag', npmTag, '--access', 'public'];
  const { status } = spawnSync('npm', args, { stdio: 'inherit' });
  // It may be there although npm says it failed, when only the answer got lost
  const end = Date.now() + (status === 0 ? PATIENCE : Math.min(PATIENCE, 20_000));
  while (!(await isThere(name))) {
    if (Date.now() > end)
      throw new Error(`${name}@${version} is not on npm (npm ended with ${status})`);
    await Bun.sleep(Math.min(PATIENCE / 10, 5000));
  }
  console.log(`${name}@${version} is published`);
}

checkSums(folder, process.env.WEBTTY_CHECKSUM);
const tagsBefore = await distTags(MAIN_PACKAGE);
// An old run that is started again must not take people back
const [mine, current] = [version, tagsBefore[npmTag] ?? ''].map(parseVersion);
if (mine && current && compareVersions(mine, current) < 0)
  throw new Error(`npm's ${npmTag} is ${tagsBefore[npmTag]} already, newer than ${version}`);

const systems = SYSTEMS.map(packageOf);
// All of them first: with one wrong file, nothing may go out
const there = await Promise.all([...systems, MAIN_PACKAGE].map(isThere));
if (what === 'systems') {
  for (const name of systems) await publish(name);
} else {
  const missing = systems.filter((_, i) => !there[i]);
  if (missing.length) throw new Error(`not on npm yet: ${missing.join(', ')}`);
  const before = tagsBefore.latest;
  await publish(MAIN_PACKAGE);
  const tags = await distTags(MAIN_PACKAGE);
  console.log(`npm's tags of ${MAIN_PACKAGE}: ${JSON.stringify(tags)}`);
  if (npmTag !== 'latest' && tags.latest !== before)
    throw new Error(
      `latest was ${before} and is ${tags.latest} now: npm dist-tag add ${MAIN_PACKAGE}@${before} latest`,
    );
}
