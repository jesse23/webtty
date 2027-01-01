// A throwaway place to rehearse releases in (service, ADR 083): a git remote with webtty's
// branches, a clone of it, a registry and a stand-in for GitHub's releases.

import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { versionMark } from '../../npm-packages/folders';
import { MAIN_PACKAGE, packageOf, SYSTEMS } from '../../npm-packages/packages';
import { type Npm, startNpm } from './npm';
import { Run, type Start } from './workflow';

const ROOT = path.resolve(import.meta.dirname, '../../..');

/** Writes `webtty-<system>` for every system into `folder`. */
export type Build = (version: string, folder: string) => void;

/** Programs that do nothing but say their version; `salt` makes them other files. */
export const standIns =
  (salt = ''): Build =>
  (version, folder) => {
    for (const system of SYSTEMS) {
      const text = `#!/bin/sh\necho '${version}'\nexit\n${salt}${versionMark(version)}`;
      fs.writeFileSync(path.join(folder, `webtty-${system}`), text, { mode: 0o755 });
    }
  };

export class Rehearsal {
  private made = 0;
  /** The run that was started last. */
  last?: Run;
  build: Build = standIns();

  private constructor(
    readonly root: string,
    readonly npm: Npm,
    readonly env: Record<string, string>,
  ) {}

  /** webtty 2.3.2 is out, and `next` is ahead of `main`. */
  static async make(upstream?: string): Promise<Rehearsal> {
    const root = fs.mkdtempSync(path.join(fs.realpathSync(os.tmpdir()), 'webtty-release-'));
    const npm = startNpm(upstream);
    for (const folder of ['home', 'bin', 'releases', 'tmp']) fs.mkdirSync(path.join(root, folder));
    const gh = path.join(import.meta.dirname, 'gh.ts');
    const start = `#!/bin/sh\nexec '${process.execPath}' '${gh}' "$@"\n`;
    fs.writeFileSync(path.join(root, 'bin/gh'), start, { mode: 0o755 });
    // No token but this one, which no other registry knows
    const login = `${npm.url.replace('http:', '')}:_authToken=rehearsal\n`;
    fs.writeFileSync(path.join(root, 'home/.npmrc'), login);
    const outer = Object.entries(process.env).filter(
      ([key, value]) =>
        value !== undefined && !/^(npm_|node_auth|github_|gh_|git_|actions_)/i.test(key),
    ) as [string, string][];
    const rehearsal = new Rehearsal(root, npm, {
      ...Object.fromEntries(outer),
      PATH: [path.join(root, 'bin'), path.dirname(process.execPath), process.env.PATH].join(':'),
      HOME: path.join(root, 'home'),
      TMPDIR: path.join(root, 'tmp'),
      GIT_CONFIG_NOSYSTEM: '1',
      GIT_CONFIG_GLOBAL: path.join(root, 'home/.gitconfig'),
      GH_RELEASES: path.join(root, 'releases'),
      WEBTTY_NPM_PATIENCE: '300',
      npm_config_registry: npm.url,
      npm_config_userconfig: path.join(root, 'home/.npmrc'),
      npm_config_cache: path.join(root, 'npm-cache'),
      npm_config_update_notifier: 'false',
    });
    if (!upstream) {
      const old = { dist: { integrity: 'sha512-old', tarball: '' } };
      const { versions, 'dist-tags': tags } = await npm.packument(MAIN_PACKAGE);
      versions['2.3.2'] = old;
      tags.latest = '2.3.2';
    }
    await rehearsal.sh(
      'git init -q --bare -b main remote.git && git clone -q remote.git clone',
      root,
    );
    await rehearsal.sh(`git config user.name rehearsal && git config user.email rehearsal@localhost
      git checkout -q -b main && ln -s '${ROOT}/scripts' scripts && echo scripts >> .git/info/exclude
      echo packages >> .git/info/exclude
      git commit -q --allow-empty -m 'feat: webtty 2' && git tag v2.3.2
      git checkout -q -b next && git commit -q --allow-empty -m 'build(native): webtty 3'
      git push -q origin main next v2.3.2`);
    return rehearsal;
  }

  get clone(): string {
    return path.join(this.root, 'clone');
  }

  /** Not the synchronous way: the registry runs in this process. */
  async sh(script: string, cwd = this.clone): Promise<string> {
    const child = Bun.spawn(['bash', '-e', '-c', script], {
      cwd,
      env: this.env,
      stdout: 'pipe',
      stderr: 'pipe',
    });
    const [out, err, code] = await Promise.all([
      new Response(child.stdout).text(),
      new Response(child.stderr).text(),
      child.exited,
    ]);
    if (code !== 0) throw new Error(`${script}\n${out}${err}`);
    return out.trim();
  }

  async commit(branch: string, message: string): Promise<void> {
    await this.sh(`git checkout -q ${branch}; git commit -q --allow-empty -m '${message}'
      git push -q origin ${branch}`);
  }

  /** Starts the workflow. What the remote has is fetched first, as on a new runner. */
  async release(branch: string, inputs?: Start['inputs']): Promise<Run> {
    await this.sh(`git checkout -q ${branch}; git fetch -q --tags`);
    const commit = await this.sh('git rev-parse HEAD');
    const ci = async (version: string) => {
      const [programs, packages] = ['programs', 'packages'].map((name) =>
        path.join(this.root, `${name}-${++this.made}`),
      );
      fs.mkdirSync(programs);
      this.build(version, programs);
      const pack = path.join(ROOT, 'scripts/npm-packages/pack.ts');
      const said = await this.sh(`bun '${pack}' ${version} '${programs}' '${packages}' ${commit}`);
      return { packages, checksum: /^checksum=(.*)$/m.exec(said)?.[1] ?? '' };
    };
    this.last = new Run({ clone: this.clone, env: this.env, ci }, { branch, inputs });
    return this.last.go();
  }

  /** The next release on GitHub stops with half of its files. */
  breakGitHub(): void {
    fs.writeFileSync(path.join(this.root, 'releases/fault'), '');
  }

  /** The tag's commit at the remote, or nothing. */
  tag(name: string): Promise<string> {
    return this.sh(`git ls-remote origin refs/tags/${name} | cut -f1`);
  }

  releaseOf(tag: string): { isDraft: boolean; prerelease: boolean; notes: string } | undefined {
    const file = path.join(this.root, 'releases', tag, 'release.json');
    return fs.existsSync(file) ? JSON.parse(fs.readFileSync(file, 'utf8')) : undefined;
  }

  async tags(name = MAIN_PACKAGE): Promise<Record<string, string>> {
    return { ...(await this.npm.packument(name))['dist-tags'] };
  }

  /** The placeholders that the owner publishes by hand. */
  async placeholders(): Promise<void> {
    const made = path.join(this.root, 'placeholders');
    await this.sh(`bun '${ROOT}/scripts/release/placeholders.ts' '${made}'
      for folder in '${made}'/*; do npm publish "$folder" --access public --tag placeholder 2>&1; done`);
  }

  end(): void {
    this.npm.stop();
    fs.rmSync(this.root, { recursive: true, force: true, maxRetries: 5, retryDelay: 200 });
  }
}

export const SYSTEM_PACKAGES = SYSTEMS.map(packageOf);
