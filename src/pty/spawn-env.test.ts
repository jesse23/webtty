// Tests for the spawn environment: the config's `env` over the server's, and the locale
// fallback per platform (ADR 030).
import { describe, expect, test } from 'bun:test';
import { spawnEnv } from './spawn-env';

describe('spawnEnv', () => {
  test("the config's env wins over the server's", () => {
    expect(spawnEnv({ A: 'base', B: 'base', LANG: 'x' }, { A: 'config' }, 'linux')).toEqual({
      A: 'config',
      B: 'base',
      LANG: 'x',
    });
  });

  test.each([
    ['darwin', { LANG: 'en_US.UTF-8' }],
    ['linux', { LANG: 'C.UTF-8' }],
    ['win32', {}],
  ])('without a locale on %s, adds %p', (platform, added) => {
    expect(spawnEnv({}, {}, platform)).toEqual(added);
  });

  test('empty locale variables count as unset', () => {
    expect(spawnEnv({ LANG: '', LC_ALL: '', LC_CTYPE: '' }, {}, 'darwin').LANG).toBe('en_US.UTF-8');
  });

  test.each(['LANG', 'LC_ALL', 'LC_CTYPE'])('a %s set anywhere is left alone', (name) => {
    const locale = { [name]: 'de_DE.UTF-8' };
    expect(spawnEnv(locale, {}, 'darwin')).toEqual(locale);
    expect(spawnEnv({}, locale, 'darwin')).toEqual(locale);
  });

  test('does not change the environments it is given', () => {
    const base = {};
    const config = {};
    spawnEnv(base, config, 'darwin');
    expect([base, config]).toEqual([{}, {}]);
  });
});
