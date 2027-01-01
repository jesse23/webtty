import { describe, expect, test } from 'bun:test';
import { PROFILES, randomSteps, shrink } from './random';

describe('randomSteps', () => {
  test('are the same for a seed and others for another', () => {
    const steps = (seed: number) => JSON.stringify(randomSteps(PROFILES.shell, seed));
    expect(steps(7)).toBe(steps(7));
    expect(steps(7)).not.toBe(steps(8));
  });

  test('resize only where the profile says so', () => {
    const resizes = (kind: keyof typeof PROFILES) =>
      Array.from({ length: 50 }, (_, seed) => randomSteps(PROFILES[kind], seed))
        .flat()
        .filter((step) => typeof step !== 'string').length;
    expect(resizes('output')).toBe(0);
    expect(resizes('resizes')).toBeGreaterThan(20);
  });
});

describe('shrink', () => {
  test('leaves the steps and the pieces that the failure needs, whole sequences too', () => {
    const steps = ['abc', [20, 5] as const, '\x1b[31mred\x1b[2Jend', 'more', [9, 9] as const];
    const fails = (list: readonly unknown[]) =>
      list.some((step) => String(step).includes('\x1b[2J')) &&
      list.some((step) => step === steps[1]);
    expect(shrink(steps, fails)).toEqual([[20, 5], '\x1b[2J']);
  });
});
