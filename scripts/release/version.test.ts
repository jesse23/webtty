import { describe, expect, test } from 'bun:test';
import {
  type Branch,
  bumpOf,
  compareVersions,
  formatVersion,
  nextVersion,
  parseVersion,
  releaseNotes,
  type Version,
} from './version';

const commit = (subject: string, body = '') => ({ hash: '0123456789', subject, body });
const v = (text: string) => parseVersion(text) as Version;

test('a version is read and written', () => {
  for (const text of ['3.0.0', '3.12.1-beta.10']) expect(formatVersion(v(`v${text}`))).toBe(text);
  for (const text of ['3.0', 'latest', '3.0.0-rc.1', 'v3.0.0-beta', 'x3.0.0'])
    expect(parseVersion(text)).toBeUndefined();
});

test('their order', () => {
  const sorted = ['2.9.9', '3.0.0-beta.2', '3.0.0-beta.10', '3.0.0', '3.0.1-beta.1', '3.10.0'];
  expect([...sorted].reverse().map(v).sort(compareVersions).map(formatVersion)).toEqual(sorted);
});

test('what a commit asks for', () => {
  expect(bumpOf(commit('fix(client): x'))).toBe('patch');
  expect(bumpOf(commit('perf: x'))).toBe('patch');
  expect(bumpOf(commit('feat: x'))).toBe('minor');
  expect(bumpOf(commit('feat!: x'))).toBe('major');
  expect(bumpOf(commit('build(native)!: x'))).toBe('major');
  expect(bumpOf(commit('docs: x', 'text\n\nBREAKING CHANGE: y'))).toBe('major');
  for (const text of ['docs: x', 'build(native): x', 'fix the thing', 'Merge main'])
    expect(bumpOf(commit(text))).toBeUndefined();
});

describe('the next version', () => {
  const cases: [Branch, string[], string[], string[], string | undefined][] = [
    ['next', ['2.3.2'], ['build: x'], [], '3.0.0-beta.1'],
    ['next', ['2.3.2', '3.0.0-beta.1', '3.0.0-beta.9'], ['fix: x'], [], '3.0.0-beta.10'],
    ['next', ['2.3.2', '3.0.0-beta.1'], ['fix: x'], ['3.0.0-beta.2'], '3.0.0-beta.3'],
    ['next', ['3.0.0', '3.0.0-beta.4'], ['feat: x'], [], '3.1.0-beta.1'],
    ['next', ['3.0.0'], ['docs: x'], [], '3.0.1-beta.1'],
    ['main', ['2.4.0', '3.0.0-beta.4'], ['docs: x'], [], '3.0.0'],
    ['main', ['2.4.0'], ['docs: x'], ['3.0.0'], '3.0.1'],
    ['main', ['2.4.0', '3.0.0'], ['docs: x'], [], undefined],
    ['main', ['2.4.0', '3.0.0'], ['docs: x', 'fix: x'], [], '3.0.1'],
    ['main', ['3.0.0', '3.1.0'], ['fix: x', 'feat: x'], [], '3.2.0'],
    ['main', ['3.1.0'], ['feat!: x'], [], '4.0.0'],
  ];
  test.each(cases)(
    '%s after %j with %j, without %j: %s',
    (branch, tags, commits, skipped, next) => {
      const found = nextVersion(
        branch,
        tags.map(v),
        commits.map((text) => commit(text)),
        skipped.map(v),
      );
      expect(found && formatVersion(found)).toBe(next as string);
    },
  );
});

test('the notes', () => {
  expect(releaseNotes([commit('docs: a'), commit('fix: b'), commit('feat!: c')])).toBe(
    '## Breaking changes\n\n- feat!: c (0123456)\n\n## Fixes\n\n- fix: b (0123456)\n\n## Other changes\n\n- docs: a (0123456)\n',
  );
});
