import { describe, expect, test } from 'bun:test';
import {
  parseThemeColor,
  rendererOptions,
  toEngineConfig,
} from '../../terminal/core/option-mapping';
import type { ITerminalOptions } from '../../terminal/interfaces';
import { terminalOptions } from '../support/plain-options';

// Terminal's options as the engine's config and the renderer's options.

describe('parseThemeColor', () => {
  test.each([
    ['#d4d4d4', 0xd4d4d4],
    ['#000000', 0],
    ['#fff', 0xffffff],
    ['#0a1', 0x00aa11],
    ['rgb(1, 2, 3)', 0x010203],
    ['rgb(255,0,128)', 0xff0080],
    ['#zzzzzz', undefined],
    ['red', undefined],
    ['', undefined],
    [undefined, undefined],
  ])('%p is %p', (color, expected) => {
    expect(parseThemeColor(color)).toBe(expected);
  });
});

describe('toEngineConfig', () => {
  const config = (options: Partial<ITerminalOptions>) => toEngineConfig(terminalOptions(options));

  test('passes scrollbackLines through to the engine, 0 too (ADR 046)', () => {
    expect(config({ scrollbackLines: 10000 }).scrollbackLines).toBe(10000);
    expect(config({ scrollbackLines: 0 }).scrollbackLines).toBe(0);
  });

  test('leaves unset and invalid colours undefined, so #000000 is black (ADR 042)', () => {
    const engine = config({
      theme: { foreground: '#d4d4d4', background: '#000000', red: 'nope', green: '#0dbc79' },
    });
    expect(engine).toMatchObject({ fgColor: 0xd4d4d4, bgColor: 0, cursorColor: undefined });
    expect(engine.palette?.slice(0, 3)).toEqual([undefined, undefined, 0x0dbc79]);
  });

  test('puts the 16 ANSI colours in palette order, the bright ones last', () => {
    const engine = config({
      theme: { black: '#000001', white: '#000008', brightWhite: '#000010' },
    });
    expect(engine.palette).toHaveLength(16);
    expect([engine.palette?.[0], engine.palette?.[7], engine.palette?.[15]]).toEqual([1, 8, 16]);
  });

  test('passes cursorStyle and cursorBlink as the engine default cursor (ADR 049)', () => {
    expect(config({ cursorStyle: 'bar', cursorBlink: true })).toMatchObject({
      cursorStyle: 'bar',
      cursorBlink: true,
    });
  });

  test('passes clipboardWrite, desktopNotifications and resizePullScrollback (ADR 052, ADR 056, ADR 077)', () => {
    expect(
      config({ clipboardWrite: false, desktopNotifications: false, resizePullScrollback: false }),
    ).toMatchObject({
      clipboardWrite: false,
      desktopNotifications: false,
      resizePullScrollback: false,
    });
  });
});

describe('rendererOptions', () => {
  test("are the terminal's font and theme", () => {
    const theme = { background: '#000' };
    const options = terminalOptions({ fontSize: 18, theme });
    expect(rendererOptions(options)).toEqual({
      fontSize: 18,
      fontFamily: 'monospace',
      theme,
    });
  });
});
