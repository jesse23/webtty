import { describe, expect, test } from 'bun:test';
import {
  cellSize,
  deviceScale,
  type KittyTerminal,
  scrollbackLength,
  scrollOffset,
} from './kitty-terminal';

const getCursor = () => ({ x: 0, y: 0 });

const open: KittyTerminal = {
  canvas: {} as HTMLElement,
  write: () => {},
  viewportY: 0,
  renderer: { getMetrics: () => ({ width: 9, height: 18 }), scrollOffset: 7 },
  engine: { getCursor, isAlternateScreen: () => false, getScrollbackLength: () => 120 },
};

describe('kitty terminal readers', () => {
  test('read the renderer and the engine', () => {
    expect(cellSize(open)).toEqual({ width: 9, height: 18 });
    expect(scrollOffset(open)).toBe(7);
    expect(scrollbackLength(open)).toBe(120);
  });

  test('the alternate screen has no scrollback', () => {
    const term: KittyTerminal = {
      ...open,
      engine: { getCursor, isAlternateScreen: () => true, getScrollbackLength: () => 120 },
    };
    expect(scrollbackLength(term)).toBe(0);
  });

  test.each([
    [{ width: 10, height: 20 }, 2, { x: 2, y: 2 }],
    [{ width: 10, height: 20 }, 0, { x: 1, y: 1 }],
    [{ width: 9.6, height: 20.4 }, 1.25, { x: 12 / 9.6, y: 26 / 20.4 }],
  ])('deviceScale(%o, %d)', (cell, dpr, scale) => {
    expect(deviceScale(cell, dpr)).toEqual(scale);
  });
});
