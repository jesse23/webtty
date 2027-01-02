import { describe, expect, test } from 'bun:test';
import { type WheelAccumulator, wheelArrowKey, wheelArrows, wheelTicks } from './wheel-ticks';

describe('wheelTicks', () => {
  const fresh = (): WheelAccumulator => ({ accum: 0, dir: 0 });
  const PIXEL = 0;
  const LINE = 1;
  const PAGE = 2;

  test('a line delta is one tick per event, down positive and up negative', () => {
    const acc = fresh();
    expect(wheelTicks(acc, { deltaY: 3, deltaMode: LINE }, 14, 1)).toBe(1);
    expect(wheelTicks(acc, { deltaY: -3, deltaMode: LINE }, 14, 1)).toBe(-1);
  });

  test('a page delta is one tick per event too', () => {
    expect(wheelTicks(fresh(), { deltaY: 1, deltaMode: PAGE }, 14, 1)).toBe(1);
  });

  test('speed above 1 sends several ticks per line event', () => {
    expect(wheelTicks(fresh(), { deltaY: 3, deltaMode: LINE }, 14, 3)).toBe(3);
  });

  test('speed below 1 accumulates across events', () => {
    const acc = fresh();
    expect(wheelTicks(acc, { deltaY: 3, deltaMode: LINE }, 14, 0.5)).toBe(0);
    expect(wheelTicks(acc, { deltaY: 3, deltaMode: LINE }, 14, 0.5)).toBe(1);
    expect(wheelTicks(acc, { deltaY: 3, deltaMode: LINE }, 14, 0.5)).toBe(0);
  });

  test('pixel deltas count one tick per cell height, ignoring speed', () => {
    const acc = fresh();
    expect(wheelTicks(acc, { deltaY: 7, deltaMode: PIXEL }, 14, 3)).toBe(0);
    expect(wheelTicks(acc, { deltaY: 7, deltaMode: PIXEL }, 14, 3)).toBe(1);
    expect(wheelTicks(acc, { deltaY: -42, deltaMode: PIXEL }, 14, 3)).toBe(-3);
  });

  test('a direction change drops the remainder', () => {
    const acc = fresh();
    expect(wheelTicks(acc, { deltaY: 10, deltaMode: PIXEL }, 14, 1)).toBe(0);
    expect(wheelTicks(acc, { deltaY: -10, deltaMode: PIXEL }, 14, 1)).toBe(0);
    expect(wheelTicks(acc, { deltaY: -4, deltaMode: PIXEL }, 14, 1)).toBe(-1);
    expect(wheelTicks(acc, { deltaY: 10, deltaMode: PIXEL }, 14, 1)).toBe(0);
  });
});

describe('wheelArrows', () => {
  const acc = (): WheelAccumulator => ({ accum: 0, dir: 0 });

  test('slow trackpad deltas add up to one arrow per line', () => {
    const a = acc();
    const sent = [3, 3, 3, 3, 3, 3].map((d) => wheelArrows(a, { deltaY: d, deltaMode: 0 }, 17, 40));
    expect(sent).toEqual([0, 0, 0, 0, 0, 1]);
  });

  test('a Firefox notch of 3 lines sends 3 arrows', () => {
    expect(wheelArrows(acc(), { deltaY: -3, deltaMode: 1 }, 17, 40)).toBe(-3);
  });

  test('a large delta is not capped', () => {
    expect(wheelArrows(acc(), { deltaY: 340, deltaMode: 0 }, 17, 40)).toBe(20);
  });

  test('page deltas scale by rows, and a direction change drops the remainder', () => {
    const a = acc();
    expect(wheelArrows(a, { deltaY: 1, deltaMode: 2 }, 17, 40)).toBe(40);
    expect(wheelArrows(a, { deltaY: 10, deltaMode: 0 }, 17, 40)).toBe(0);
    expect(wheelArrows(a, { deltaY: -10, deltaMode: 0 }, 17, 40)).toBe(0);
  });
});

describe('wheelArrowKey', () => {
  test('normal cursor keys are ESC [ A/B', () => {
    expect(wheelArrowKey(-1, false)).toBe('\x1b[A');
    expect(wheelArrowKey(1, false)).toBe('\x1b[B');
  });

  test('application cursor keys (DECCKM), as less sets, are ESC O A/B', () => {
    expect(wheelArrowKey(-1, true)).toBe('\x1bOA');
    expect(wheelArrowKey(1, true)).toBe('\x1bOB');
  });
});
