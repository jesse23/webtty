// What starts a release, and what each of its jobs may do (ADR 083).
import { expect, test } from 'bun:test';
import fs from 'node:fs';
import path from 'node:path';
import { SYSTEMS } from '../npm-packages/packages';
import { readWorkflow, type Workflow } from './rehearsal/workflow';

const { on, permissions, concurrency, jobs } = readWorkflow();

test('only a push to main starts it by itself', () => {
  expect(Object.keys(on).sort()).toEqual(['push', 'workflow_dispatch']);
  expect(on.push).toEqual({ branches: ['main'] });
});

test('releases come one after the other, and none is ended halfway or left out', () => {
  expect(concurrency).toEqual({ group: 'release', queue: 'max', 'cancel-in-progress': false });
});

test('each job may do no more than it needs', () => {
  expect(permissions).toEqual({});
  const read = { contents: 'read' };
  expect(Object.fromEntries(Object.entries(jobs).map(([k, job]) => [k, job.permissions]))).toEqual({
    plan: read,
    ci: read,
    systems: { ...read, 'id-token': 'write' },
    available: read,
    tag: { contents: 'write' },
    webtty: { ...read, 'id-token': 'write' },
    done: read,
  });
});

test('no other workflow may log in to npm, and nothing that may is installed first', () => {
  const folder = path.resolve(import.meta.dir, '../../.github/workflows');
  const others = fs.readdirSync(folder).filter((file) => file !== 'release.yml');
  for (const file of others)
    expect(fs.readFileSync(path.join(folder, file), 'utf8')).not.toContain('id-token');
  for (const name of ['systems', 'available', 'tag', 'webtty', 'done'])
    expect(jobs[name].steps?.map(({ run }) => run ?? '').join('\n')).not.toMatch(
      /install|bunx|npx/,
    );
});

test('each job that has the packages compares them with those of the tests', () => {
  for (const name of ['systems', 'available', 'tag', 'webtty', 'done'])
    expect(jobs[name].steps?.at(-1)?.env?.WEBTTY_CHECKSUM).toBe('${{ needs.ci.outputs.checksum }}');
});

test('every system has its job', () => {
  expect(jobs.systems.strategy?.matrix).toEqual({ system: [...SYSTEMS] });
});

test('no Bun comes from a cache, and the actions of a release cannot change', () => {
  const folder = path.resolve(import.meta.dir, '../../.github/workflows');
  for (const file of fs.readdirSync(folder)) {
    const text = fs.readFileSync(path.join(folder, file), 'utf8');
    const { jobs } = Bun.YAML.parse(text) as Workflow;
    const steps = Object.values(jobs).flatMap((job) => job.steps ?? []);
    for (const step of steps.filter(({ uses }) => uses?.startsWith('oven-sh/setup-bun')))
      expect(step.with?.['no-cache']).toBe(true);
    if (file !== 'release.yml') continue;
    for (const { uses } of steps) if (uses) expect(uses).toMatch(/@[0-9a-f]{40}$/);
  }
});

test('no check may fail and be passed over', () => {
  const folder = path.resolve(import.meta.dir, '../../.github/workflows');
  for (const file of fs.readdirSync(folder))
    expect(fs.readFileSync(path.join(folder, file), 'utf8')).not.toMatch(
      /continue-on-error|\|\|\s*(true|:|echo|exit 0)|set \+e/,
    );
});

test('a release goes on only if every job of ci.yml ran', () => {
  const file = path.resolve(import.meta.dir, '../../.github/workflows/ci.yml');
  const ci = Bun.YAML.parse(fs.readFileSync(file, 'utf8')) as Workflow & {
    on: { workflow_call: { outputs: { checksum: { value: string } } } };
  };
  expect(ci.on.workflow_call.outputs.checksum.value).toContain('jobs.all-systems.outputs.checksum');
  const last = ci.jobs['all-systems'];
  const needed = (name: string): string[] =>
    [ci.jobs[name].needs ?? []].flat().flatMap((other) => [other, ...needed(other)]);
  const all = new Set(['all-systems', ...needed('all-systems')]);
  expect([...all].sort()).toEqual(Object.keys(ci.jobs).sort());
  expect(last.if).toBeUndefined();
  expect(jobs.systems.if).toBe("needs.ci.outputs.checksum != ''");
});
