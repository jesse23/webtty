import { beforeAll, describe, expect, test } from 'bun:test';
import { screenCells } from '../test-support/engine-rows';
import { THEME } from '../test-support/terminal-text';
import { loadEngine } from '../test-support/wasm';
import type { EngineTerminal, TerminalEngine } from './engine-types';

// Cells read through Ghostty grid refs (ADR 042, ADR 061): OSC 8 hyperlink URIs on screen
// and in scrollback, wrap flags, and the cell lookups the selection and search use.

let engine: TerminalEngine;

beforeAll(async () => {
  engine = await loadEngine();
});

function term(cols = 40, rows = 10, config: object = THEME): EngineTerminal {
  return engine.createTerminal(cols, rows, config);
}

describe('engine: hyperlinks (ADR 042)', () => {
  test('marks OSC 8 hyperlinks and resolves their URIs on screen and in scrollback', () => {
    const t = term(40, 5);
    t.write('\x1b]8;;https://example.com/a\x1b\\link\x1b]8;;\x1b\\ plain');
    expect((screenCells(t, 0) ?? []).slice(0, 6).map((c) => c.hyperlink_id)).toEqual([
      1, 1, 1, 1, 0, 0,
    ]);
    expect(t.linkAt(t.getScrollbackLength() + 0, 0)).toBe('https://example.com/a');
    expect(t.linkAt(t.getScrollbackLength() + 0, 5)).toBeNull();
    t.write('\r\n'.repeat(10));
    expect(t.getScrollbackLength()).toBeGreaterThan(0);
    expect(t.linkAt(0, 3)).toBe('https://example.com/a');
    expect(t.linkAt(0, 6)).toBeNull();
    // Longer than the first buffer tried.
    const long = `https://example.com/${'p'.repeat(1500)}`;
    t.write(`\x1b]8;;${long}\x1b\\long\x1b]8;;\x1b\\`);
    expect(t.linkAt(t.getScrollbackLength() + t.getCursor().y, 0)).toBe(long);
    t.free();
  });
});
