// Builds the page of an earlier commit in a folder of its own (service, ADR 084). The repository
// and its working tree stay as they are.

import fs from 'node:fs';
import path from 'node:path';
import type { Intended } from './intended';

const ROOT = path.resolve(import.meta.dir, '../..');
const LIST = 'scripts/page-compare/intended.json';

/** Runs a command and returns what it printed; throws if it fails. */
export async function run(cmd: string[], cwd = ROOT): Promise<string> {
  const child = Bun.spawn(cmd, { cwd, stdout: 'pipe', stderr: 'pipe' });
  const [out, err] = await Promise.all([
    new Response(child.stdout).text(),
    new Response(child.stderr).text(),
  ]);
  if (await child.exited) throw new Error(`${cmd.join(' ')}\n${err}${out}`);
  return out;
}

const has = async (commit: string, file: string) =>
  (await run(['git', 'ls-tree', '--name-only', commit, file])) !== '';

/** The commit at which this tree left `base`: `base` itself, if it is an ancestor. */
export const startOf = async (base: string) =>
  (await run(['git', 'merge-base', base, 'HEAD'])).trim();

/** Whether the page of `commit` is for the native program, as it is since version 3 (ADR 080). */
export const isForProgram = (commit: string) => has(commit, 'native/webtty');

/** What `commit` has in its list of intended differences. */
export async function intendedAt(commit: string): Promise<Intended[]> {
  return (await has(commit, LIST))
    ? JSON.parse(await run(['git', 'show', `${commit}:${LIST}`]))
    : [];
}

/** Builds this working tree and returns its `dist/`. */
export async function buildHere(): Promise<string> {
  await run([process.execPath, 'run', 'build']);
  return path.join(ROOT, 'dist');
}

/** Builds `commit` in `folder` and returns its `dist/`. */
export async function buildAt(commit: string, folder: string): Promise<string> {
  fs.mkdirSync(folder, { recursive: true });
  const archive = `${folder}.tar`;
  await run(['git', 'archive', '--output', archive, commit]);
  await run(['tar', '-xf', archive, '-C', folder]);
  await run([process.execPath, 'install', '--frozen-lockfile'], folder);
  await run([process.execPath, 'run', 'build'], folder);
  return path.join(folder, 'dist');
}
