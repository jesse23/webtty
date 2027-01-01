// Whole releases with the commands of release.yml, against a registry and a git remote on this
// machine (ADR 083). The programs are stand-ins. They need the licences that the build writes.
import { describe, expect, test } from 'bun:test';
import fs from 'node:fs';
import path from 'node:path';
import { Rehearsal, SYSTEM_PACKAGES, standIns } from './rehearsal/place';

const BUILT = fs.existsSync(path.resolve(import.meta.dir, '../../dist/THIRD_PARTY_LICENSES'));
const BETA = '3.0.0-beta.1';
const DONE = 'plan success, ci success, systems success, tag success, webtty success';
const FINISHED = 'plan success, ci skipped, systems skipped, tag skipped, webtty success';
const NOTHING = 'plan success, ci skipped, systems skipped, tag skipped, webtty skipped';
const REFUSED = NOTHING.replace('plan success', 'plan failure');
const all = (version: string) => [...SYSTEM_PACKAGES, 'webtty'].map((name) => `${name}@${version}`);

describe.skipIf(!BUILT)('a release', () => {
  /** Each in a place of its own, so they run side by side. */
  const release = (name: string, body: (here: Rehearsal) => Promise<void>) =>
    test.concurrent(name, async () => {
      const here = await Rehearsal.make();
      try {
        await here.placeholders();
        here.npm.uploads.length = 0;
        await body(here);
      } catch (error) {
        console.log(`${name}, the last run:\n${here.last?.log}`);
        throw error;
      } finally {
        here.end();
      }
    }, 120_000);

  release('betas, 3.0.0 and what comes after', async (here) => {
    const first = await here.release('next');
    expect([first.story, here.npm.uploads]).toEqual([DONE, all(BETA)]);
    expect(await here.tags()).toEqual({ latest: '2.3.2', next: BETA });
    expect(await here.tags(SYSTEM_PACKAGES[0])).toEqual({
      latest: '0.0.0-placeholder',
      placeholder: '0.0.0-placeholder',
      next: BETA,
    });
    const head = await here.sh('git rev-parse next');
    expect(await here.tag(`v${BETA}`)).toBe(head);
    expect(here.releaseOf(`v${BETA}`)).toMatchObject({ isDraft: false, prerelease: true });
    expect((await here.npm.packument('webtty')).versions[BETA].gitHead).toBe(head);

    expect((await here.release('next')).story).toBe(NOTHING);
    await here.commit('next', 'docs: a word');
    expect((await here.release('next')).story).toBe(DONE);
    expect(await here.tags()).toEqual({ latest: '2.3.2', next: '3.0.0-beta.2' });

    await here.sh('git checkout -q main && git merge -q --squash next');
    await here.commit('main', 'build(native): webtty 3');
    expect((await here.release('main', { major: '3.0.0' })).story).toBe(DONE);
    expect(await here.tags()).toEqual({ latest: '3.0.0', next: '3.0.0-beta.2' });
    expect(here.releaseOf('v3.0.0')?.prerelease).toBe(false);

    await here.commit('main', 'docs: a word');
    expect((await here.release('main')).story).toBe(NOTHING);
    await here.commit('main', 'fix: a fault');
    expect((await here.release('main')).story).toBe(DONE);
    expect((await here.tags()).latest).toBe('3.0.1');
    expect(here.releaseOf('v3.0.1')?.notes).toMatch(/^## Fixes\n\n- fix: a fault \(\w{7}\)/);

    // `next` does not have 3.0.0 yet
    await here.commit('next', 'fix: another');
    const old = await here.release('next');
    expect([old.story, old.jobs.plan.log]).toEqual([
      REFUSED,
      expect.stringContaining('Merge main into next'),
    ]);
    await here.sh('git merge -q -m merge main && git push -q origin next');
    expect((await here.release('next')).story).toBe(DONE);
    expect((await here.tags()).next).toBe('3.0.2-beta.1');
  });

  release('a push to main gives nobody a new major version', async (here) => {
    await here.release('next');
    here.npm.uploads.length = 0;
    await here.sh('git checkout -q main && git merge -q --squash next');
    await here.commit('main', 'feat: a pull request with the wrong base');
    const nothing = async (inputs?: Parameters<typeof here.release>[1]) => {
      const run = await here.release('main', inputs);
      expect([run.story, here.npm.uploads, await here.tag('v3.0.0')]).toEqual([REFUSED, [], '']);
      return run.jobs.plan.log;
    };
    const command = 'gh workflow run release.yml --ref main';
    expect(await nothing()).toContain(`${command} -f major=3.0.0\n`);
    expect(await nothing({ major: '3.0.1' })).toContain('the next version is 3.0.0');
    expect(await nothing({ skip: '3.0.0' })).toContain(`${command} -f major=3.0.1 -f skip=3.0.0\n`);
    expect(await here.tags()).toEqual({ latest: '2.3.2', next: BETA });
    expect((await here.release('next', { major: '3.0.0' })).story).toBe(REFUSED);

    // Begun on purpose, and stopped before webtty: a push does not finish it either
    here.npm.faults.set('webtty', 'refused');
    await here.release('main', { major: '3.0.0' });
    await here.commit('main', 'fix: later');
    const push = await here.release('main');
    expect([push.story, (await here.tags()).latest]).toEqual([REFUSED, '2.3.2']);
    expect(push.jobs.plan.log).toContain(`${command} -f tag=v3.0.0\n`);
    expect((await here.release('main', { tag: 'v3.0.0' })).story).toBe(FINISHED);
    // After that, a fix goes out by itself
    expect((await here.release('main')).story).toBe(DONE);
    expect((await here.tags()).latest).toBe('3.0.1');
  });

  release('after a fault with a system package, the same run finishes it', async (here) => {
    here.npm.faults.set(SYSTEM_PACKAGES[2], 'refused');
    const run = await here.release('next');
    expect(run.story).toBe(
      'plan success, ci success, systems failure, tag skipped, webtty skipped',
    );
    expect(here.npm.uploads).toEqual(all(BETA).slice(0, 2));
    expect([await here.tag(`v${BETA}`), await here.tags()]).toEqual(['', { latest: '2.3.2' }]);

    // A new run would build other files, also for a later commit
    await here.commit('next', 'fix: a fault');
    const other = await here.release('next');
    expect(other.story).toBe(REFUSED);
    expect(other.jobs.plan.log).toContain('gh run rerun <id> --failed');

    expect((await run.go()).story).toBe(DONE);
    expect(here.npm.uploads).toEqual(all(BETA));
    expect(run.jobs.systems.log.match(/is there already, the same file/g)).toHaveLength(2);
  });

  release('a version that is given up is passed over', async (here) => {
    here.npm.faults.set(SYSTEM_PACKAGES[2], 'refused');
    const old = await here.release('next');
    expect((await here.release('next', { skip: BETA })).story).toBe(DONE);
    expect(await here.tags()).toEqual({ latest: '2.3.2', next: '3.0.0-beta.2' });
    // Its run, started again now, would take people back
    expect((await old.go()).story).toContain('systems failure');
    expect(old.jobs.systems.log).toContain("npm's next is 3.0.0-beta.2 already");
    expect(await here.tags()).toEqual({ latest: '2.3.2', next: '3.0.0-beta.2' });
  });

  release('after a fault with the GitHub release, the same run finishes it', async (here) => {
    here.breakGitHub();
    const run = await here.release('next');
    expect(run.story).toBe(
      'plan success, ci success, systems success, tag failure, webtty skipped',
    );
    expect([(await here.tag(`v${BETA}`)) !== '', here.releaseOf(`v${BETA}`)?.isDraft]).toEqual([
      true,
      true,
    ]);
    expect((await here.tags()).next).toBeUndefined();
    expect((await run.go()).story).toBe(DONE);
    expect(here.releaseOf(`v${BETA}`)?.isDraft).toBe(false);
    expect(here.npm.uploads).toEqual(all(BETA));
  });

  release('after a fault with webtty, a new run finishes it, also by its tag', async (here) => {
    here.npm.faults.set('webtty', 'refused');
    const run = await here.release('next');
    expect(run.story).toBe(DONE.replace('webtty success', 'webtty failure'));
    expect(await here.tags()).toEqual({ latest: '2.3.2' });
    await here.commit('next', 'fix: a fault');
    // Its build would be another one: nothing may be built
    here.build = standIns('other');
    expect((await here.release('next')).story).toBe(FINISHED);
    expect(here.npm.uploads).toEqual(all(BETA));
    expect((await here.release('next', { tag: `v${BETA}` })).story).toBe(FINISHED);
    expect(here.npm.uploads).toEqual(all(BETA));
    expect((await here.release('next')).story).toBe(DONE);
    expect((await here.tags()).next).toBe('3.0.0-beta.2');
  });

  release('an upload whose answer got lost is no fault', async (here) => {
    here.npm.faults.set(SYSTEM_PACKAGES[0], 'answer lost');
    expect((await here.release('next')).story).toBe(DONE);
  });

  release('with another file on npm, nothing is published', async (here) => {
    const run = await here.release('next');
    here.npm.uploads.length = 0;
    const { versions } = await here.npm.packument(SYSTEM_PACKAGES[3]);
    versions[BETA].dist.integrity = 'sha512-other';
    delete (await here.npm.packument(SYSTEM_PACKAGES[0])).versions[BETA];
    run.jobs.systems.result = 'failure';
    await run.go();
    expect(run.jobs.systems.log).toContain('is another file');
    expect(here.npm.uploads).toEqual([]);
  });

  release('packages that are not those of the tests are not published', async (here) => {
    here.npm.faults.set(SYSTEM_PACKAGES[0], 'refused');
    const run = await here.release('next');
    run.jobs.ci.outputs.checksum = '0'.repeat(64);
    await run.go();
    expect(run.jobs.systems.log).toContain('is not the one that was tested');
    expect(here.npm.uploads).toEqual([]);
  });

  release('no other branch releases', async (here) => {
    await here.sh('git checkout -q -b 2.x main && git push -q origin 2.x');
    expect((await here.release('2.x')).story).toBe(REFUSED);
  });
});
