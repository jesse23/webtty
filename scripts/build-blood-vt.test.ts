import { describe, expect, test } from 'bun:test';
import path from 'node:path';
import { parseArgs, versionOf } from './build-blood-vt';

describe('build-blood-vt arguments', () => {
  test('a source is enough, and paths are made absolute', () => {
    expect(parseArgs(['--source', 'blood'])).toEqual({
      source: path.resolve('blood'),
      blood: 'blood',
      flags: [],
    });
  });

  test('takes the compiler, another output and flags for the compiler', () => {
    const argv = ['--source', '/b', '--blood', '/bin/b', '--out', '/o.wasm', '--', '--opt', 'z'];
    expect(parseArgs(argv)).toEqual({
      source: '/b',
      blood: '/bin/b',
      out: '/o.wasm',
      flags: ['--opt', 'z'],
    });
  });

  test('--verify builds nothing', () => expect(parseArgs(['--verify'])).toBeNull());

  test.each([
    [[], 'is missing'],
    [['--source'], 'needs a value'],
    [['--sauce', 'x'], 'unknown option'],
  ])('refuses %j', (argv, message) => expect(() => parseArgs(argv)).toThrow(message));
});

describe('versionOf', () => {
  test('is the first line that the tool prints', () => {
    expect(versionOf(process.execPath)).toBe(Bun.version);
  });

  test('throws for a tool that has none', () => {
    expect(() => versionOf('false')).toThrow('does not say its version');
  });
});
