import { describe, expect, test } from 'bun:test';
import { FakeWindow } from '../test-support/fake-window';
import { ClientTheme, DARK_QUERY, type ThemeConfig } from './client-theme';

// Which of the config's themes is in use (ADR 078), on a window whose scheme the test sets.

const theme = { background: '#101010', padding: '#202020' };
const lightTheme = { background: '#fafafa', selection: '#cccccc' };
const darkTheme = { background: '#000001' };

function setup(config: Partial<ThemeConfig>) {
  const win = new FakeWindow();
  const source = new ClientTheme({ theme, colorScheme: 'auto', ...config }, win.asWindow());
  let fired = 0;
  source.onChange(() => fired++);
  return {
    win,
    source,
    /** Plays a change of the system's scheme. */
    system: (dark: boolean) => {
      win.queries[0].matches = dark;
      win.queries[0].dispatch({ type: 'change' });
    },
    fired: () => fired,
  };
}

describe('ClientTheme', () => {
  test.each(['auto', 'light', 'dark'] as const)(
    'with `theme` alone and %s: that theme, no scheme and nothing watched',
    (colorScheme) => {
      const { win, source } = setup({ colorScheme });
      expect([source.config, source.scheme]).toEqual([theme, undefined]);
      expect(source.terminal).toEqual({ background: '#101010' });
      expect(win.queries).toEqual([]);
    },
  );

  test.each<[Partial<ThemeConfig>, object]>([
    [{ colorScheme: 'light', lightTheme, darkTheme }, lightTheme],
    [{ colorScheme: 'dark', lightTheme, darkTheme }, darkTheme],
    [{ colorScheme: 'dark', lightTheme }, theme],
    [{ colorScheme: 'light', darkTheme }, theme],
  ])('a fixed scheme takes its theme, or `theme` (%#)', (config, expected) => {
    const { win, source } = setup(config);
    expect<object>(source.config).toBe(expected);
    expect(source.scheme).toBe(config.colorScheme as 'light' | 'dark');
    expect(win.queries).toEqual([]);
  });

  test('auto follows the system until disposed', () => {
    const { win, source, system, fired } = setup({ lightTheme });
    expect(win.queries.map((q) => q.media)).toEqual([DARK_QUERY]);
    expect([source.config, source.scheme]).toEqual([theme, 'dark']);
    system(false);
    expect([source.config, source.scheme]).toEqual([lightTheme, 'light']);
    expect(source.terminal).toEqual({
      background: '#fafafa',
      selectionBackground: '#cccccc',
      selectionForeground: '#fafafa',
    });
    system(true);
    expect([source.config, source.scheme, fired()]).toEqual([theme, 'dark', 2]);
    source.dispose();
    system(false);
    expect([source.scheme, fired()]).toEqual(['dark', 2]);
  });
});
