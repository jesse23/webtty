import { afterEach, describe, expect, test } from 'bun:test';
import { browserClock } from '../../terminal/core/clock';

// The page's clock forwards to the globals, read at each call, so a fake put in their place
// later is used too.

const g = globalThis as Record<string, unknown>;
const NAMES = ['window', 'performance', 'requestAnimationFrame', 'cancelAnimationFrame'];
const saved = NAMES.map((name) => [name, g[name]] as const);
afterEach(() => {
  for (const [name, value] of saved) g[name] = value;
});

describe('browserClock', () => {
  test("times on the window's timers, the page's frames and performance.now()", () => {
    const calls: string[] = [];
    const log =
      (name: string, result?: number) =>
      (...args: unknown[]) => {
        calls.push([name, ...args.filter((arg) => typeof arg !== 'function')].join(' '));
        return result;
      };
    g.window = {
      setTimeout: log('setTimeout', 1),
      clearTimeout: log('clearTimeout'),
      setInterval: log('setInterval', 2),
      clearInterval: log('clearInterval'),
    };
    g.requestAnimationFrame = log('frame', 3);
    g.cancelAnimationFrame = log('cancelFrame');
    g.performance = { now: log('now', 4) };
    const run = () => {};
    expect([
      browserClock.setTimeout(run, 16),
      browserClock.setInterval(run, 50),
      browserClock.requestAnimationFrame(run),
      browserClock.now(),
    ]).toEqual([1, 2, 3, 4]);
    browserClock.clearTimeout(1);
    browserClock.clearInterval(2);
    browserClock.cancelAnimationFrame(3);
    expect(calls).toEqual([
      'setTimeout 16',
      'setInterval 50',
      'frame',
      'now',
      'clearTimeout 1',
      'clearInterval 2',
      'cancelFrame 3',
    ]);
  });
});
