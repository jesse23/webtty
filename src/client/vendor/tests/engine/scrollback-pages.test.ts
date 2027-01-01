import { beforeAll, describe, expect, test } from 'bun:test';
import type { GhosttyTerminal, TerminalEngine } from '../../engine/engine-types';
import { lines, rowText, scrollbackText, THEME } from '../support/terminal-text';
import { loadEngine } from '../support/wasm';

// The scrollback page cache (ADR 043, ADR 061): rows above the active screen read a page
// at a time, kept per generation, least recently used dropped first.

let engine: TerminalEngine;

beforeAll(async () => {
  engine = await loadEngine();
});

function term(cols = 40, rows = 10, config: object = THEME): GhosttyTerminal {
  return engine.createTerminal(cols, rows, config);
}

describe('scrollback pages: through the terminal', () => {
  test('keeps scrolled-off rows, oldest first', () => {
    const t = term(20, 5, { scrollbackLines: 0 });
    t.write(lines(50));
    expect(t.getScrollbackLength()).toBe(45);
    expect(scrollbackText(t, 0)).toBe('line 1');
    expect(scrollbackText(t, 44)).toBe('line 45');
    expect(t.getScrollbackLine(45)).toBeNull();
    expect(rowText(t, 0)).toBe('line 46');
    expect(rowText(t, 4)).toBe('line 50');
    t.free();
  });

  test('keeps active-screen coordinates while the view is scrolled up', () => {
    const t = term(20, 5, { scrollbackLines: 0 });
    t.write(lines(50));
    t.setViewportOffset(7);
    expect(t.isRowDirty(0)).toBe(true);
    expect(rowText(t, 0)).toBe('line 46');
    expect(rowText(t, 4)).toBe('line 50');
    expect(scrollbackText(t, 38)).toBe('line 39');
    expect(scrollbackText(t, 44)).toBe('line 45');
    const viewport = t.getViewport();
    expect(viewport.length).toBe(100);
    expect(String.fromCodePoint(viewport[80 + 5].codepoint)).toBe('5');
    expect(t.getCursor()).toMatchObject({ x: 7, y: 4 });
    // Output snaps the view back to the bottom.
    t.write('\r\nline 51');
    expect(rowText(t, 4)).toBe('line 51');
    expect(t.needsFullRedraw()).toBe(true);
    t.free();
  });
});
