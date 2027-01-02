import { describe, expect, test } from 'bun:test';
import { Blood } from '../engine/blood/blood';
import { screenCells } from '../test-support/engine-rows';
import { WASM_URL } from '../test-support/wasm';
import * as barrel from './index';

// The terminal's public barrel is the only path app code imports it through
// (ADR 060, ADR 061). Its runtime surface is pinned here so the splits behind the
// facades cannot drop or rename an export by accident.

describe('the terminal barrel', () => {
  test('exports the same runtime names', () => {
    expect(Object.keys(barrel).sort()).toEqual([
      'AT_ONCE',
      'DisposableStore',
      'EventEmitter',
      'FRAME_MS',
      'Glide',
      'Terminal',
      'deviceCellPixels',
      'easeOutCubic',
      'linear',
      'listen',
      'toDisposable',
      'watchDevicePixelRatio',
    ]);
  });

  test('the engine loads from a path, as the page does, and runs a terminal', async () => {
    const engine: barrel.TerminalEngine = await Blood.load(WASM_URL);
    const term = engine.createTerminal(10, 2);
    term.write('hi\r\nthere');
    const text = (y: number) =>
      (screenCells(term, y) ?? [])
        .map((cell) => String.fromCodePoint(cell.codepoint || 32))
        .join('');
    expect(text(0).trimEnd()).toBe('hi');
    expect(text(1).trimEnd()).toBe('there');
    term.free();
  });
});
