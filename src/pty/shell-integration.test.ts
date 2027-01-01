// Tests for what a shell is started with, over a fake platform, environment and filesystem:
// which shells get the integration and when it is left out (ADR 074). The scripts themselves
// run in real shells in native/webtty/tests/shell-scripts.test.ts.
import { describe, expect, test } from 'bun:test';
import fs from 'node:fs';
import path from 'node:path';
import {
  liveShellIntegrationDeps,
  type ShellIntegrationDeps,
  type ShellStart,
  shellStart,
} from './shell-integration';

const DIR = '/opt/my pkg/shell-integration';
const ZDOTDIR = path.join(DIR, 'zsh');
const RCFILE = path.join(DIR, 'bash', 'webtty.bash');
const SCRIPTS = { [path.join(ZDOTDIR, '.zshenv')]: '# zsh', [RCFILE]: '# bash' };
const NONE: ShellStart = { args: [], env: {} };

/** Deps that see only `files`, on macOS with an empty environment unless told otherwise. */
function deps(
  files: Record<string, string> = SCRIPTS,
  overrides: Partial<ShellIntegrationDeps> = {},
): ShellIntegrationDeps {
  return { platform: 'darwin', baseEnv: {}, readText: (file) => files[file], ...overrides };
}

describe('shellStart', () => {
  test.each(['/bin/bash', '/opt/homebrew/bin/bash', 'bash'])('%s gets --rcfile', (shell) => {
    expect(shellStart(shell, {}, DIR, deps())).toEqual({ args: ['--rcfile', RCFILE], env: {} });
  });

  test.each(['/bin/zsh', 'zsh'])('%s gets ZDOTDIR and no argument', (shell) => {
    expect(shellStart(shell, {}, DIR, deps())).toEqual({ args: [], env: { ZDOTDIR } });
  });

  test.each([
    '/bin/sh',
    '/usr/bin/fish',
    '/bin/dash',
    '/bin/zsh-5.9',
    '/bin/bash -l',
    '/x/bash.sh',
    '',
  ])('%p is started untouched', (shell) => {
    expect(shellStart(shell, {}, DIR, deps())).toEqual(NONE);
  });

  test.each(['/usr/bin/bash', '/usr/bin/zsh'])('%s is started untouched on Windows', (shell) => {
    expect(shellStart(shell, {}, DIR, deps(SCRIPTS, { platform: 'win32' }))).toEqual(NONE);
  });

  test.each(['/bin/bash', '/bin/zsh'])('%s is started untouched if its script is gone', (shell) => {
    expect(shellStart(shell, {}, DIR, deps({}))).toEqual(NONE);
  });

  test.each([
    ['the server environment', {}, { ZDOTDIR: '/base' }, '/base'],
    ['the config, which wins', { ZDOTDIR: '/config' }, { ZDOTDIR: '/base' }, '/config'],
    ['an empty value, kept as one', { ZDOTDIR: '' }, {}, ''],
  ])('zsh is handed the original ZDOTDIR from %s', (_name, env, baseEnv, original) => {
    const start = shellStart('/bin/zsh', env, DIR, deps(SCRIPTS, { baseEnv }));
    expect(start.env).toEqual({ ZDOTDIR, WEBTTY_ZDOTDIR: original });
  });

  test.each([
    ['/etc/zshenv', 'export ZDOTDIR=$HOME/.config/zsh', NONE],
    ['/etc/zsh/zshenv', 'unsetopt RCS', NONE],
    ['/etc/zshenv', 'export PATH=/usr/bin:/bin', { args: [], env: { ZDOTDIR } }],
    // As in Debian's file, only a comment names the option
    ['/etc/zsh/zshenv', '# or if NO_RCS is set\nPATH=/bin # rcs', { args: [], env: { ZDOTDIR } }],
  ])('zsh with a system %s of %p', (file, text, expected) => {
    expect(shellStart('/bin/zsh', {}, DIR, deps({ ...SCRIPTS, [file]: text }))).toEqual(expected);
  });
});

describe('liveShellIntegrationDeps', () => {
  test('reads the real platform, environment and files', () => {
    const live = liveShellIntegrationDeps();
    expect(live.platform).toBe(process.platform);
    expect(live.baseEnv).toBe(process.env);
    expect(live.readText(import.meta.path)).toBe(fs.readFileSync(import.meta.path, 'utf8'));
    expect(live.readText(path.join(import.meta.dir, 'missing'))).toBeUndefined();
  });

  test('finds the scripts of this checkout', () => {
    const dir = path.resolve(import.meta.dir, '../../native/webtty/shell-integration');
    expect(liveShellIntegrationDeps().readText(path.join(dir, 'zsh', '.zshenv'))).toContain(
      'sched',
    );
    expect(liveShellIntegrationDeps().readText(path.join(dir, 'bash', 'webtty.bash'))).toContain(
      'PROMPT_COMMAND',
    );
  });
});
