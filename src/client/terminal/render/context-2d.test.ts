import { describe, expect, test } from 'bun:test';
import { context2d } from './context-2d';

const canvasWith = (ctx: unknown) => ({ getContext: () => ctx }) as unknown as HTMLCanvasElement;

describe('context2d', () => {
  test("is the canvas's own context", () => {
    const ctx = {} as CanvasRenderingContext2D;
    expect(context2d(canvasWith(ctx))).toBe(ctx);
  });

  test('says so when the browser gives none', () => {
    expect(() => context2d(canvasWith(null))).toThrow('Failed to get 2D rendering context');
  });
});
