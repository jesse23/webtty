// Tests for the client-safe config view: the served keys, their order and the legacy
// `scrollback` key (ADR 062).
import { describe, expect, test } from 'bun:test';
import { toClientConfig } from './client-view';
import { CLIENT_CONFIG_KEYS } from './config-schema';
import { DEFAULT_CONFIG, DEFAULT_THEME } from './defaults';

describe('toClientConfig', () => {
  test('keeps exactly the client keys, in the order /api/config has always sent them', () => {
    expect(Object.keys(toClientConfig(DEFAULT_CONFIG))).toEqual([
      'cols',
      'rows',
      'fontSize',
      'fontFamily',
      'cursorStyle',
      'cursorStyleBlink',
      'scrollback',
      'scrollbackLines',
      'theme',
      'lightTheme',
      'darkTheme',
      'colorScheme',
      'copyOnSelect',
      'rightClickBehavior',
      'clipboardWrite',
      'bellTitle',
      'desktopNotifications',
      'mouseScrollSpeed',
      'padding',
      'keyboardBindings',
      'conpty',
    ]);
  });

  test('serialises DEFAULT_CONFIG to the pinned JSON', () => {
    expect(JSON.stringify(toClientConfig(DEFAULT_CONFIG, false))).toBe(
      JSON.stringify({
        cols: 80,
        rows: 24,
        fontSize: 13,
        fontFamily: "Menlo, Consolas, 'DejaVu Sans Mono', monospace, 'STIX Two Text'",
        cursorStyle: 'bar',
        cursorStyleBlink: true,
        scrollback: 262144,
        scrollbackLines: 10000,
        theme: DEFAULT_THEME,
        colorScheme: 'auto',
        copyOnSelect: true,
        rightClickBehavior: 'contextMenu',
        clipboardWrite: true,
        bellTitle: true,
        desktopNotifications: true,
        mouseScrollSpeed: 1,
        padding: 0,
        keyboardBindings: [],
        conpty: false,
      }),
    );
  });

  test('never carries a server-only key', () => {
    const view = toClientConfig({
      ...DEFAULT_CONFIG,
      env: { SECRET: 'x' },
      logs: true,
      allowedOrigins: ['https://a.example'],
    });
    for (const key of [
      'port',
      'host',
      'allowedOrigins',
      'shell',
      'term',
      'colorTerm',
      'logs',
      'env',
    ]) {
      expect(key in view).toBe(false);
    }
    expect(Object.keys(view)).toHaveLength(CLIENT_CONFIG_KEYS.length + 1);
  });

  test('says whether the server runs on Windows, and nothing in the config changes it', () => {
    expect(toClientConfig(DEFAULT_CONFIG).conpty).toBe(process.platform === 'win32');
    expect(toClientConfig({ ...DEFAULT_CONFIG, conpty: false } as never, true).conpty).toBe(true);
  });

  test('passes the configured values through unchanged', () => {
    const bindings = [{ key: 'enter', mods: ['shift'], chars: 'x' }];
    const view = toClientConfig({ ...DEFAULT_CONFIG, cols: 132, keyboardBindings: bindings });
    expect(view.cols).toBe(132);
    expect(view.keyboardBindings).toBe(bindings);
  });
});
