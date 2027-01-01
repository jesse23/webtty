// What starts a release, and what each of its jobs may do (ADR 083).
import { expect, test } from 'bun:test';
import fs from 'node:fs';
import path from 'node:path';
import { readWorkflow } from './rehearsal/workflow';

const { on, permissions, concurrency, jobs } = readWorkflow();

test('only a push to main starts it by itself', () => {
  expect(Object.keys(on).sort()).toEqual(['push', 'workflow_dispatch']);
  expect(on.push).toEqual({ branches: ['main'] });
});

test('releases come one after the other, and none is ended halfway', () => {
  expect(concurrency).toEqual({ group: 'release', 'cancel-in-progress': false });
});

test('each job may do no more than it needs', () => {
  expect(permissions).toEqual({});
  const read = { contents: 'read' };
  expect(Object.fromEntries(Object.entries(jobs).map(([k, job]) => [k, job.permissions]))).toEqual({
    plan: read,
    ci: read,
    systems: { ...read, 'id-token': 'write' },
    tag: { contents: 'write' },
    webtty: { ...read, 'id-token': 'write' },
  });
});

test('no other workflow may log in to npm, and nothing that may is installed first', () => {
  const folder = path.resolve(import.meta.dir, '../../.github/workflows');
  const others = fs.readdirSync(folder).filter((file) => file !== 'release.yml');
  for (const file of others)
    expect(fs.readFileSync(path.join(folder, file), 'utf8')).not.toContain('id-token');
  for (const name of ['systems', 'tag', 'webtty'])
    expect(jobs[name].steps?.map(({ run }) => run ?? '').join('\n')).not.toMatch(
      /install|bunx|npx/,
    );
});
