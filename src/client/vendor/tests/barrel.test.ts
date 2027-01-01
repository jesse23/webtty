import { describe, expect, test } from 'bun:test';
import { loadBlood } from '../blood/load-blood';
import * as barrel from '../ghostty-web';
import { BLOOD_WASM_PATH, WASM_PATH } from './support/wasm';

// The vendored layer's public barrel is the only path app code imports it through
// (ADR 060, ADR 061). Its runtime surface is pinned here so the splits behind the
// facades cannot drop or rename an export by accident.

describe('the ghostty-web barrel', () => {
  test('exports the same runtime names', () => {
    expect(Object.keys(barrel).sort()).toEqual([
      'AT_ONCE',
      'CanvasRenderer',
      'CellFlags',
      'DirtyState',
      'DisposableStore',
      'EventEmitter',
      'FRAME_MS',
      'FitAddon',
      'Ghostty',
      'Glide',
      'InputHandler',
      'Key',
      'KeyAction',
      'KeyEncoderOption',
      'LinkDetector',
      'Mods',
      'OSC8LinkProvider',
      'OfficialTerminal',
      'SelectionManager',
      'Terminal',
      'UrlRegexProvider',
      'easeOutCubic',
      'linear',
      'listen',
      'toDisposable',
      'watchDevicePixelRatio',
    ]);
  });

  test.each([
    ['the official wasm', (path: string) => barrel.Ghostty.load(path), WASM_PATH],
    ["Blood's pkg/vt", loadBlood, BLOOD_WASM_PATH],
  ])('loads %s from a path, as the page does, and runs a terminal', async (_, load, path) => {
    const engine: barrel.TerminalEngine = await load(path);
    const term = engine.createTerminal(10, 2);
    term.write('hi\r\nthere');
    const text = (y: number) =>
      (term.getLine(y) ?? []).map((cell) => String.fromCodePoint(cell.codepoint || 32)).join('');
    expect(text(0).trimEnd()).toBe('hi');
    expect(text(1).trimEnd()).toBe('there');
    term.free();
  });
});
