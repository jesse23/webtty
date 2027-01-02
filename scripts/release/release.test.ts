// Whole releases with the commands of release.yml, against a registry and a git remote on this
// machine (ADR 083). The programs are stand-ins. They need the licences that the build writes.
import { describe, expect, test } from 'bun:test';
import fs from 'node:fs';
import path from 'node:path';
import { Rehearsal, SYSTEM_PACKAGES, standIns } from './rehearsal/place';
import type { Run } from './rehearsal/workflow';

const BUILT = fs.existsSync(path.resolve(import.meta.dir, '../../dist/THIRD_PARTY_LICENSES'));
const BETA = '3.0.0-beta.1';
const DONE =
  'plan success, ci success, systems success, available success, tag success, webtty success, done success';
const FINISHED =
  'plan success, ci skipped, systems skipped, available skipped, tag skipped, webtty success, done success';
const NOTHING =
  'plan success, ci skipped, systems skipped, available skipped, tag skipped, webtty skipped, done skipped';
const REFUSED = NOTHING.replace('plan success', 'plan failure');
/** A run that stopped in this job. */
const stoppedIn = (job: string) => {
  const [before, after] = DONE.split(`${job} success`);
  return `${before}${job} failure${after.replaceAll('success', 'skipped')}`;
};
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
    const again = await here.release('main');
    expect([again.story, again.jobs.plan.log]).toEqual([
      REFUSED,
      expect.stringContaining(`${command} -f tag=v3.0.0\n`),
    ]);
    await here.commit('main', 'fix: later');
    const push = await here.release('main');
    expect([push.story, (await here.tags()).latest]).toEqual([REFUSED, '2.3.2']);
    expect((await here.release('main', { tag: 'v3.0.0' })).story).toBe(FINISHED);
    // After that, a fix goes out by itself
    expect((await here.release('main')).story).toBe(DONE);
    expect((await here.tags()).latest).toBe('3.0.1');
  });

  release('after a fault with a system package, the same run finishes it', async (here) => {
    here.npm.faults.set(SYSTEM_PACKAGES[2], 'refused');
    const run = await here.release('next');
    expect(run.story).toBe(stoppedIn('systems'));
    const [first, second, missing, last, webtty] = all(BETA);
    expect(here.npm.uploads).toEqual([first, second, last]);
    expect([await here.tag(`v${BETA}`), await here.tags()]).toEqual(['', { latest: '2.3.2' }]);

    // A new run would build other files, also for a later commit
    await here.commit('next', 'fix: a fault');
    const other = await here.release('next');
    expect(other.story).toBe(REFUSED);
    expect(other.jobs.plan.log).toContain('gh run rerun <id> --failed');

    expect((await run.go()).story).toBe(DONE);
    expect(here.npm.uploads).toEqual([first, second, last, missing, webtty]);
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
    expect(run.story).toBe(stoppedIn('tag'));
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
    expect(run.story).toBe(stoppedIn('webtty'));
    expect(await here.tags()).toEqual({ latest: '2.3.2' });
    // Its build would be another one: nothing may be built
    here.build = standIns('other');
    expect((await here.release('next')).story).toBe(FINISHED);
    expect(here.npm.uploads).toEqual(all(BETA));
    await here.commit('next', 'fix: a fault');
    expect((await here.release('next', { tag: `v${BETA}` })).story).toBe(FINISHED);
    expect(here.npm.uploads).toEqual(all(BETA));
    expect((await here.release('next')).story).toBe(DONE);
    expect((await here.tags()).next).toBe('3.0.0-beta.2');
  });

  release('a repair on main does not publish the broken version', async (here) => {
    await here.sh('git checkout -q main');
    await here.release('main', { major: '3.0.0' });
    await here.commit('main', 'fix: this one is broken');
    here.npm.faults.set('webtty', 'refused');
    await here.release('main');
    await here.commit('main', 'fix: the repair');
    const push = await here.release('main');
    expect([push.story, (await here.tags()).latest]).toEqual([REFUSED, '3.0.0']);
    expect(push.jobs.plan.log).toContain('--ref main -f tag=v3.0.1\n');
    expect(push.jobs.plan.log).toContain('--ref main -f skip=3.0.1\n');
    expect((await here.release('main', { skip: '3.0.1' })).story).toBe(DONE);
    expect((await here.tags()).latest).toBe('3.0.2');
    expect((await here.npm.packument('webtty')).versions['3.0.1']).toBeUndefined();
  });

  release('what was given up stays so, and several can be', async (here) => {
    here.npm.faults.set('webtty', 'refused');
    await here.release('next');
    await here.commit('next', 'fix: the repair');
    here.npm.faults.set(SYSTEM_PACKAGES[1], 'refused');
    await here.release('next', { skip: BETA });
    const forgot = await here.release('next');
    expect([forgot.story, await here.tags()]).toEqual([REFUSED, { latest: '2.3.2' }]);
    const one = await here.release('next', { skip: BETA });
    expect(one.jobs.plan.log).toContain(`-f skip=${BETA},3.0.0-beta.2`);
    const both = await here.release('next', { skip: `${BETA},3.0.0-beta.2` });
    expect([both.story, (await here.tags()).next]).toEqual([DONE, '3.0.0-beta.3']);
  });

  release('no run takes npm or GitHub back to an older version', async (here) => {
    await here.release('main', { major: '3.0.0' });
    await here.commit('main', 'fix: this one is broken');
    here.npm.faults.set(SYSTEM_PACKAGES[0], 'refused');
    const old = await here.release('main');
    here.npm.faults.set(SYSTEM_PACKAGES[0], 'refused');
    await here.release('main', { skip: '3.0.1' });
    await here.release('main', { skip: '3.0.1,3.0.2' });
    expect((await here.tags()).latest).toBe('3.0.3');
    // As if the packages of 3.0.1 were out already, and only the tag were missing
    old.jobs.systems.result = 'success';
    old.jobs.available.result = 'success';
    await old.go();
    expect([old.story, await here.tag('v3.0.1')]).toEqual([stoppedIn('tag'), '']);
    expect(old.jobs.tag.log).toContain("npm's latest is 3.0.3 already");

    // 3.5.0 came out some other way, and main does not know its tag
    (await here.npm.packument('webtty'))['dist-tags'].latest = '3.5.0';
    await here.commit('main', 'fix: another');
    const older = await here.release('main');
    expect([older.story, older.jobs.plan.log]).toEqual([
      REFUSED,
      expect.stringContaining("npm's latest is 3.5.0 already"),
    ]);
  });

  release('that npm does not know webtty is an error', async (here) => {
    here.npm.faults.set('webtty', 'refused');
    const run = await here.release('next');
    for (const answer of [
      new Response('{}', { status: 404 }),
      Response.json({ 'dist-tags': { dev: '0.0.0-development' }, versions: {} }),
    ]) {
      here.npm.wrong.set('webtty', answer);
      expect((await run.go()).story).toBe(stoppedIn('webtty'));
      expect(here.npm.uploads).toEqual(all(BETA).slice(0, 4));
    }
    here.npm.wrong.set('webtty', new Response('{}', { status: 404 }));
    expect((await here.release('next')).story).toBe(REFUSED);
  });

  release('webtty is not published without all system packages', async (here) => {
    here.npm.faults.set('webtty', 'refused');
    const run = await here.release('next');
    delete (await here.npm.packument(SYSTEM_PACKAGES[1])).versions[BETA];
    here.npm.uploads.length = 0;
    await run.go();
    expect(run.jobs.webtty.log).toContain(`not on npm yet: ${SYSTEM_PACKAGES[1]}`);
    expect(here.npm.uploads).toEqual([]);
  });

  release('a beta that became latest is an alarm, another version 2 is not', async (here) => {
    here.npm.after = ({ name, 'dist-tags': tags }) => {
      if (name === 'webtty') tags.latest = '2.3.3';
    };
    expect((await here.release('next')).story).toBe(DONE);
    here.npm.after = ({ name, 'dist-tags': tags }) => {
      if (name === 'webtty') tags.latest = tags.next;
    };
    await here.commit('next', 'fix: a fault');
    const run = await here.release('next');
    expect(run.story).toBe(stoppedIn('done'));
    expect(run.jobs.done.log).toContain('npm dist-tag add webtty@<version> latest');
  });

  release('a tag on another commit, or a release with other files, stops it', async (here) => {
    here.breakGitHub();
    const run = await here.release('next');
    const tag = `v${BETA}`;
    await here.sh(`git push -q -f origin main:refs/tags/${tag}`);
    await run.go();
    expect([run.jobs.tag.result, run.jobs.tag.log]).toEqual([
      'failure',
      expect.stringContaining(`${tag} is on `),
    ]);
    await here.sh(`git push -q -f origin next:refs/tags/${tag}`);
    const folder = path.join(here.root, 'releases', tag);
    fs.writeFileSync(path.join(folder, 'SHA256SUMS'), 'other\n');
    fs.writeFileSync(path.join(folder, 'release.json'), JSON.stringify({ isDraft: false }));
    await run.go();
    expect([run.story, run.jobs.tag.log]).toEqual([
      stoppedIn('tag'),
      expect.stringContaining('has other files'),
    ]);
  });

  release('an upload whose answer got lost is no fault', async (here) => {
    here.npm.faults.set(SYSTEM_PACKAGES[0], 'answer lost');
    expect((await here.release('next')).story).toBe(DONE);
  });

  release('npm shows a package only some time after it has taken it', async (here) => {
    here.env.WEBTTY_NPM_PATIENCE = '20000';
    here.npm.slow = 5000;
    here.npm.after = ({ name }) => {
      if (name === SYSTEM_PACKAGES[3])
        here.npm.wrong.set(name, new Response('{}', { status: 404 }));
      const tags = { latest: '0.0.0-stage' };
      if (name === 'webtty') here.npm.wrong.set(name, Response.json({ 'dist-tags': tags }));
    };
    await here.sh('git checkout -q main && git merge -q --ff-only next && git push -q origin main');
    const run = await here.release('main', { major: '3.0.0' });
    expect([run.story, here.npm.uploads]).toEqual([DONE, all('3.0.0')]);
    expect(run.jobs.available.log).toContain('waiting for npm: not on npm yet: ');
    expect(run.jobs.done.log).toContain('waiting for npm: not on npm yet: webtty');
    expect(await here.tags()).toEqual({ latest: '3.0.0' });
  });

  release(
    'failed jobs that run again while npm shows nothing upload nothing twice',
    async (here) => {
      here.npm.slow = 1e9;
      here.npm.faults.set(SYSTEM_PACKAGES[0], 'answer lost');
      const run = await here.release('next');
      expect(run.story).toBe(stoppedIn('systems'));
      // npm refuses the same version again: so it has it
      expect((await run.go()).story).toBe(stoppedIn('available'));
      expect(run.jobs.systems.log).toContain(`npm had ${SYSTEM_PACKAGES[0]}@${BETA} already`);
      expect((await run.go()).story).toBe(stoppedIn('available'));
      expect([here.npm.uploads, await here.tag(`v${BETA}`)]).toEqual([all(BETA).slice(0, 4), '']);

      here.npm.slow = 0;
      here.npm.after = () => {
        here.npm.slow = 1e9;
      };
      // From here on only webtty hides
      here.npm.faults.set('webtty', 'refused');
      expect((await run.go()).story).toBe(stoppedIn('webtty'));
      expect((await run.go()).story).toBe(stoppedIn('done'));
      // A new run does not build it again, nor does npm get it twice
      const other = await here.release('next');
      expect(other.story).toBe(FINISHED.replace('done success', 'done failure'));
      here.npm.slow = 0;
      expect([(await run.go()).story, (await other.go()).story]).toEqual([DONE, FINISHED]);
      expect([here.npm.uploads, (await here.tags()).next]).toEqual([all(BETA), BETA]);
    },
  );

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
    const untested = async (run: Run, job: string) => {
      const { checksum } = run.jobs.ci.outputs;
      run.jobs.ci.outputs.checksum = '0'.repeat(64);
      await run.go();
      expect([run.jobs[job].result, run.jobs[job].log]).toEqual([
        'failure',
        expect.stringContaining('is not the one that was tested'),
      ]);
      run.jobs.ci.outputs.checksum = checksum;
    };
    for (const name of SYSTEM_PACKAGES) here.npm.faults.set(name, 'refused');
    const run = await here.release('next');
    await untested(run, 'systems');
    expect(here.npm.uploads).toEqual([]);
    here.breakGitHub();
    await run.go();
    await untested(run, 'tag');
    here.npm.faults.set('webtty', 'refused');
    await run.go();
    await untested(run, 'webtty');
    expect(here.npm.uploads).toEqual(all(BETA).slice(0, 4));
    expect((await run.go()).story).toBe(DONE);
  });

  release('no other branch releases', async (here) => {
    await here.sh('git checkout -q -b 2.x main && git push -q origin 2.x');
    expect((await here.release('2.x')).story).toBe(REFUSED);
    // Nor does a tag that is called as one
    const plan = 'bun scripts/release/plan.ts refs/tags/next 2>&1 || true';
    expect(await here.sh(plan)).toContain('no releases from');
  });
});
