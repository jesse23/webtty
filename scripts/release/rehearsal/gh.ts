#!/usr/bin/env bun
// Stands in for the `gh` of GitHub: releases are folders in `GH_RELEASES` (entry, ADR 083).
// The file `fault` there makes the next `create` stop with half of the files in a draft.

import { spawnSync } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';

const root = process.env.GH_RELEASES as string;
const [group, command, tag, ...rest] = process.argv.slice(2);
const fail = (text: string): never => {
  console.error(text);
  process.exit(1);
};
const option = (name: string) => rest[rest.indexOf(name) + 1];

if (group === 'auth') process.exit(0);
if (group !== 'release') fail(`no stand-in for gh ${group}`);
const folder = path.join(root, tag);
const info = path.join(folder, 'release.json');
const files = () => fs.readdirSync(folder).filter((file) => file !== 'release.json');

if (command === 'create') {
  const { stdout } = spawnSync('git', ['ls-remote', 'origin', `refs/tags/${tag}`]);
  if (!stdout.length) fail(`tag ${tag} doesn't exist in the repo`);
  if (rest.includes('--target')) fail('HTTP 403: Resource not accessible by integration');
  if (fs.existsSync(info)) fail(`a release with the same tag name already exists: ${tag}`);
  fs.mkdirSync(folder, { recursive: true });
  const assets = rest
    .filter((text) => path.isAbsolute(text) || /\.tgz$|SHA256SUMS$/.test(text))
    .filter((text) => text !== option('--notes-file'));
  const fault = path.join(root, 'fault');
  const broken = fs.existsSync(fault);
  fs.rmSync(fault, { force: true });
  for (const file of broken ? assets.slice(0, 2) : assets)
    fs.copyFileSync(file, path.join(folder, path.basename(file)));
  const notes = fs.readFileSync(option('--notes-file'), 'utf8');
  const prerelease = rest.includes('--prerelease');
  fs.writeFileSync(info, JSON.stringify({ tagName: tag, isDraft: broken, prerelease, notes }));
  if (broken) fail('HTTP 502');
} else {
  if (!fs.existsSync(info)) fail('release not found');
  if (command === 'view') console.log(fs.readFileSync(info, 'utf8'));
  else if (command === 'delete') fs.rmSync(folder, { recursive: true });
  else if (command === 'download') {
    fs.mkdirSync(option('--dir'), { recursive: true });
    const wanted = rest.includes('--pattern') ? [option('--pattern')] : files();
    for (const file of wanted)
      fs.copyFileSync(path.join(folder, file), path.join(option('--dir'), file));
  } else fail(`no stand-in for gh release ${command}`);
}
