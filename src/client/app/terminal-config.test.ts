import { describe, expect, test } from 'bun:test';
import type { TerminalEngine } from '../terminal';
import type { ClientConfig } from './client-config';
import { toTerminalOptions, toTerminalTheme } from './terminal-config';

const config: ClientConfig = {
  cols: 100,
  rows: 30,
  fontSize: 14,
  fontFamily: 'Menlo',
  cursorStyle: 'bar',
  cursorStyleBlink: true,
  scrollback: 256 * 1024,
  scrollbackLines: 5000,
  theme: { background: '#000000', padding: '#111111' },
  colorScheme: 'auto',
  copyOnSelect: false,
  rightClickBehavior: 'paste',
  clipboardWrite: false,
  bellTitle: true,
  desktopNotifications: false,
  mouseScrollSpeed: 2,
  padding: 8,
  keyboardBindings: [{ key: 'enter', mods: ['shift'], chars: '\n' }],
  conpty: true,
};

describe('toTerminalOptions', () => {
  test('maps the config onto the Terminal options (snapshot)', () => {
    // The engine is passed through untouched; a tagged object stands in for it.
    const loaded = { engine: 'test' } as unknown as TerminalEngine;
    const theme = { terminal: { background: '#000000' }, scheme: 'light' as const };
    const options = toTerminalOptions(config, theme, loaded);
    const { engine, theme: terminalTheme, ...rest } = options;
    expect(engine).toBe(loaded);
    expect(terminalTheme).toBe(theme.terminal);
    expect(rest).toEqual({
      cols: 100,
      rows: 30,
      cursorStyle: 'bar',
      cursorBlink: true,
      fontSize: 14,
      fontFamily: 'Menlo',
      scrollbackLines: 5000,
      mouseScrollSpeed: 2,
      copyOnSelect: false,
      rightClickBehavior: 'paste',
      clipboardWrite: false,
      desktopNotifications: false,
      resizePullScrollback: false,
      colorScheme: 'light',
    });
    const elsewhere = toTerminalOptions({ ...config, conpty: false }, theme, loaded);
    expect(elsewhere.resizePullScrollback).toBe(true);
  });
});

describe('toTerminalTheme', () => {
  test('maps purple and brightPurple onto the magenta names', () => {
    const t = toTerminalTheme({ purple: '#ab9df2', brightPurple: '#cdbdf9' });
    expect(t.magenta).toBe('#ab9df2');
    expect(t.brightMagenta).toBe('#cdbdf9');
    expect('purple' in t).toBe(false);
    expect('brightPurple' in t).toBe(false);
  });

  test('maps selection onto selectionBackground', () => {
    const t = toTerminalTheme({ selection: '#532d3d', selectionForeground: '#e0e0e0' });
    expect(t.selectionBackground).toBe('#532d3d');
    expect(t.selectionForeground).toBe('#e0e0e0');
    expect('selection' in t).toBe(false);
  });

  test('selected text takes the background colour when no selection foreground is given', () => {
    const t = toTerminalTheme({ selection: '#ffffff', background: '#000000' });
    expect(t.selectionForeground).toBe('#000000');
  });

  test('leaves the selection defaults alone when there is no selection colour', () => {
    const t = toTerminalTheme({ background: '#000000' });
    expect('selectionBackground' in t).toBe(false);
    expect('selectionForeground' in t).toBe(false);
  });

  test('keeps padding out of the terminal theme and passes other keys through', () => {
    const t = toTerminalTheme({
      padding: '#101010',
      background: '#1f2021',
      foreground: '#e0e0e0',
      red: '#ff6188',
    });
    expect('padding' in t).toBe(false);
    expect(t.background).toBe('#1f2021');
    expect(t.foreground).toBe('#e0e0e0');
    expect(t.red).toBe('#ff6188');
  });

  test('never emits undefined values', () => {
    for (const value of Object.values(
      toTerminalTheme({ purple: undefined, selection: undefined }),
    )) {
      expect(value).toBeDefined();
    }
  });
});
