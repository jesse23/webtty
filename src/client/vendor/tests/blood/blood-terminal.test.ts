import { describe, expect, test } from 'bun:test';
import { Blood } from '../../blood/blood';
import { bloodExports, loadEngine } from '../support/wasm';

const lines = (n: number) => Array.from({ length: n }, (_, i) => `line ${i}\r\n`).join('');

describe('the Blood terminal', () => {
  test('keeps about the configured number of scrollback lines', async () => {
    const term = (await loadEngine()).createTerminal(20, 5, { scrollbackLines: 300 });
    term.write(lines(5000));
    expect(term.getScrollbackLength()).toBeWithin(300, 300 + 129);
  });

  test('reads any row by its number, from the oldest in the scrollback to the last on screen', async () => {
    const term = (await loadEngine()).createTerminal(20, 3);
    term.write(`${lines(4)}\x1b[31mred\x1b[0m e\u0301\r\n中文 ✓\r\n\x1b[7mlast\x1b[0m`);
    const scrollback = term.getScrollbackLength();
    expect(scrollback).toBe(4);
    expect(term.rowAt(scrollback)?.grapheme(4)).toBe('e\u0301');
    expect([term.rowAt(-1), term.rowAt(scrollback + 3)]).toEqual([null, null]);
  });

  test('follows a row through output and a reflow, and knows when it has gone', async () => {
    const term = (await loadEngine()).createTerminal(20, 5, { scrollbackLines: 300 });
    term.write(`${'wide text that wraps over\r\n'.repeat(20)}HERE\r\n${lines(10)}`);
    const row = term.getScrollbackLength() - 7 + 1;
    const start = [...Array(row + 5).keys()].find((y) => term.rowAt(y)?.grapheme(0) === 'H');
    const ref = term.trackRow(start ?? -1);
    term.resize(60, 5);
    const now = term.untrackRow(ref) ?? -1;
    expect(term.rowAt(now)?.grapheme(0)).toBe('H');
    const gone = term.trackRow(0);
    term.write(lines(2000));
    expect(term.untrackRow(gone)).toBeNull();
    expect(term.untrackRow(gone)).toBeNull();
  });

  test('a pin replaces the one before, and without a pin the view is at the top', async () => {
    const term = (await loadEngine()).createTerminal(20, 5);
    term.write(lines(50));
    term.pinViewport(3);
    term.pinViewport(10);
    expect(term.unpinViewport()).toBe(10);
    expect(term.unpinViewport()).toBe(0);
  });

  test('uses no more memory after many terminals than after a few', async () => {
    const ex = await bloodExports();
    const blood = new Blood(ex);
    const use = (times: number) => {
      for (let i = 0; i < times; i++) {
        const term = blood.createTerminal(80, 24, { scrollbackLines: 2000 });
        term.write(lines(3000));
        term.update();
        term.resize(60, 20);
        term.free();
      }
      return ex.memory.buffer.byteLength;
    };
    const few = use(5);
    expect(use(40)).toBe(few);
  });

  test('stays at one size under output that goes on', async () => {
    const ex = await bloodExports();
    const term = new Blood(ex).createTerminal(80, 24, { scrollbackLines: 1000 });
    for (let i = 0; i < 5; i++) term.write(lines(5000));
    const before = ex.memory.buffer.byteLength;
    for (let i = 0; i < 30; i++) term.write(lines(5000));
    expect(ex.memory.buffer.byteLength).toBe(before);
  });
});
