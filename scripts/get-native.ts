// Gets the native webtty that CI built (ADR 080) and puts it where `bun run build:native` puts
// its own, for work on the page without the Blood compiler (entry). It asks GitHub through `gh`,
// which has to be logged in: anonymous users may not download what CI built.

import { spawnSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

const REPO = 'jesse23/webtty';
const TARGET = path.resolve(import.meta.dirname, '../native/webtty/webtty');
/** CI's artifact for each system, named as Node names it; the one for macOS has both programs. */
const ARTIFACTS: Record<string, string> = {
  'darwin-arm64': 'native-macos-arm64',
  'darwin-x64': 'native-macos-arm64',
  'linux-arm64': 'native-linux-arm64',
  'linux-x64': 'native-linux-x86_64',
};

interface Artifact {
  expired: boolean;
  created_at: string;
  workflow_run: {
    id: number;
    head_branch: string;
    head_sha: string;
    head_repository_id: number;
    repository_id: number;
  };
}

function fail(text: string): never {
  console.error(text);
  process.exit(1);
}

function run(command: string, args: string[]): string {
  const done = spawnSync(command, args, { encoding: 'utf8' });
  if (done.error) fail(`cannot run ${command}: ${done.error.message}`);
  if (done.status !== 0) fail(`${command} ${args.join(' ')}\n${done.stderr}`);
  return done.stdout;
}

const system = `${process.platform}-${process.arch}`;
const name = ARTIFACTS[system] ?? fail(`there is no native webtty for ${system}`);
const query = `repos/${REPO}/actions/artifacts?name=${name}&per_page=50`;
const { artifacts } = JSON.parse(run('gh', ['api', query])) as { artifacts: Artifact[] };
// Newest first. What a fork's pull request built is somebody else's program, so it is left out.
const found = artifacts
  .filter(({ expired, workflow_run: w }) => !expired && w.head_repository_id === w.repository_id)
  .sort((a, b) => b.created_at.localeCompare(a.created_at))[0];
if (!found) {
  fail('CI has no program of the last 7 days: run it on a pull request again, or build your own');
}

const folder = fs.mkdtempSync(path.join(os.tmpdir(), 'webtty-get-native-'));
try {
  const { id, head_branch: branch, head_sha: commit } = found.workflow_run;
  run('gh', ['run', 'download', String(id), '-R', REPO, '-n', name, '-D', folder]);
  run('tar', ['-xf', path.join(folder, 'native.tar'), '-C', folder, `webtty-${system}`]);
  // Not over the old file: macOS would kill a program whose file changes in place
  fs.rmSync(TARGET, { force: true });
  fs.copyFileSync(path.join(folder, `webtty-${system}`), TARGET);
  console.log(`✓ native/webtty/webtty, built by CI from ${branch} (${commit.slice(0, 7)})`);
} finally {
  fs.rmSync(folder, { recursive: true, force: true });
}
