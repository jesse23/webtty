// Tests for where the server finds its files, over an injected existsSync: the package root,
// the client root and the shell scripts (ADR 062).
import { describe, expect, test } from 'bun:test';
import fs from 'node:fs';
import path from 'node:path';
import {
  findClientRoot,
  findShellIntegration,
  projectRootOf,
  resolveServerPaths,
} from './server-paths';

const ROOT = path.resolve('/pkg');
const BUILT_SCRIPTS = path.join(ROOT, 'dist', 'shell-integration');
const SOURCE_SCRIPTS = path.join(ROOT, 'native', 'webtty', 'shell-integration');
const BUILT_HTML = path.join(ROOT, 'dist', 'client.html');

/** An existsSync that sees only `files`, and records every path it was asked about. */
function fakeFs(...files: string[]) {
  const asked: string[] = [];
  const existsSync = (p: string) => {
    asked.push(p);
    return files.includes(p);
  };
  return { existsSync, asked };
}

describe('projectRootOf', () => {
  test.each([
    ['src/server (dev checkout)', path.join(ROOT, 'src', 'server')],
    ['dist/server (bundled entry)', path.join(ROOT, 'dist', 'server')],
  ])('is two levels above %s', (_layout, moduleDir) => {
    expect(projectRootOf(moduleDir)).toBe(ROOT);
  });
});

describe('findClientRoot', () => {
  test('is dist/ once the build has put client.html there', () => {
    expect(findClientRoot(ROOT, fakeFs(BUILT_HTML).existsSync)).toBe(path.join(ROOT, 'dist'));
  });

  test('is src/client/ in a checkout that has not been built', () => {
    expect(findClientRoot(ROOT, fakeFs().existsSync)).toBe(path.join(ROOT, 'src', 'client'));
  });
});

describe('findShellIntegration', () => {
  test('is the build’s copy in dist/ when there is one', () => {
    expect(findShellIntegration(ROOT, fakeFs(BUILT_SCRIPTS).existsSync)).toBe(BUILT_SCRIPTS);
  });

  test('is the source directory in a checkout that has not been built', () => {
    expect(findShellIntegration(ROOT, fakeFs().existsSync)).toBe(SOURCE_SCRIPTS);
  });
});

describe('resolveServerPaths', () => {
  test('the built layout: dist/server/index.js with everything in dist/', () => {
    const { existsSync } = fakeFs(BUILT_HTML, BUILT_SCRIPTS);
    expect(resolveServerPaths(path.join(ROOT, 'dist', 'server'), existsSync)).toEqual({
      projectRoot: ROOT,
      clientRoot: path.join(ROOT, 'dist'),
      shellIntegrationDir: BUILT_SCRIPTS,
    });
  });

  test('the source layout: src/server/index.ts with src/client', () => {
    const { existsSync } = fakeFs();
    expect(resolveServerPaths(path.join(ROOT, 'src', 'server'), existsSync)).toEqual({
      projectRoot: ROOT,
      clientRoot: path.join(ROOT, 'src', 'client'),
      shellIntegrationDir: SOURCE_SCRIPTS,
    });
  });

  test('defaults to this checkout', () => {
    const paths = resolveServerPaths();
    expect(paths.projectRoot).toBe(path.resolve(import.meta.dir, '..', '..'));
    expect(fs.existsSync(path.join(paths.clientRoot, 'client.html'))).toBe(true);
  });
});
