import { beforeAll, describe, expect, test } from 'bun:test';
import type { EngineTerminal, TerminalEngine } from './engine-types';
import { screenCells } from '../test-support/engine-rows';
import { bgRgb, FG, RED, rgb, THEME } from '../test-support/terminal-text';
import { loadEngine } from '../test-support/wasm';

// The terminal config the engine applies (ADR 042, ADR 046, ADR 061): theme colours and
// their fallbacks, the scrollback limit in lines, and the cursor blink kept in mode 12,
// through OfficialTerminal and directly.

let engine: TerminalEngine;

beforeAll(async () => {
  engine = await loadEngine();
});

function term(cols = 40, rows = 10, config: object = THEME): EngineTerminal {
  return engine.createTerminal(cols, rows, config);
}

describe('engine: resizes behind ConPTY (ADR 077)', () => {
  // 200 lines and a prompt, then a resize after which the pty goes on at its own row
  const lost = (cols: number, rows: number, resizePullScrollback?: boolean) => {
    const t = term(123, 28, { ...THEME, resizePullScrollback });
    t.write('\x1bc'); // RIS keeps the option
    for (let i = 1; i <= 200; i++) t.write(`line ${i}.\r\n`);
    t.write('> ');
    const row = t.getCursor().y;
    t.resize(cols, rows);
    const cursor = t.getCursor().y;
    t.write(`\x1b[${row + 1};1H> next\x1b[J`);
    const last = t.getScrollbackLength() + rows - 1;
    const text = t.selectionText({ col: 0, row: 0 }, { col: cols - 1, row: last });
    t.free();
    let missing = 0;
    for (let i = 1; i <= 200; i++) if (!text.includes(`line ${i}.`)) missing++;
    return { missing, moved: cursor - row };
  };

  test.each([
    ['narrower and taller', 93, 51],
    ['taller', 123, 51],
    ['wider and taller', 160, 41],
    ['narrower', 93, 28],
  ])('%s: loses no line, and the cursor stays on its row', (_name, cols, rows) => {
    expect(lost(cols, rows, false)).toEqual({ missing: 0, moved: 0 });
  });

  test('by default the scrollback comes back, and such a pty overwrites it', () => {
    expect(lost(93, 51)).toEqual({ missing: 23, moved: 23 });
    expect(lost(93, 51, true)).toEqual({ missing: 23, moved: 23 });
  });
});

describe('engine: theme colours', () => {
  test('uses an explicitly black theme background instead of the default', () => {
    const t = term(40, 5, { fgColor: FG, bgColor: 0 });
    t.write('\x1b]11;?\x07');
    expect(t.readResponse()).toBe('\x1b]11;rgb:0000/0000/0000\x07');
    t.free();
  });

  test("sets a black palette entry as black and keeps Ghostty's default for an unset one", () => {
    const fgs = (config: object) => {
      const t = term(10, 3, config);
      t.write('\x1b[30mA\x1b[31mB');
      t.update();
      const line = screenCells(t, 0) ?? [];
      t.free();
      return [rgb(line[0]), rgb(line[1])];
    };
    const ghosttyBlack = fgs({})[0];
    expect(ghosttyBlack).not.toBe(0);
    expect(fgs({ palette: [0x000000, RED] })).toEqual([0, RED]);
    expect(fgs({ palette: [undefined, RED] })).toEqual([ghosttyBlack, RED]);
  });

  // Ghostty's render state copies the default colours only when both are set, so the
  // engine always sets both, falling back to webtty's default 0xcccccc on black.
  const defaults = (t: EngineTerminal) => {
    t.write('\x1b[1;1HA');
    t.update();
    const cell = (screenCells(t, 0) ?? [])[0];
    t.readResponse();
    t.write('\x1b]10;?\x07');
    const osc10 = t.readResponse();
    t.write('\x1b]11;?\x07');
    const osc11 = t.readResponse();
    return {
      cellFg: rgb(cell),
      cellBg: bgRgb(cell),
      osc10,
      osc11,
    };
  };

  test('falls back to the default background when only the foreground is given', () => {
    for (const config of [{ fgColor: FG }, { fgColor: FG, bgColor: undefined }]) {
      const t = term(10, 3, config);
      expect(defaults(t)).toEqual({
        cellFg: FG,
        cellBg: 0,
        osc10: '\x1b]10;rgb:d4d4/d4d4/d4d4\x07',
        osc11: '\x1b]11;rgb:0000/0000/0000\x07',
      });
      t.free();
    }
  });

  test('falls back to the default foreground when only the background is given', () => {
    const t = term(10, 3, { bgColor: 0x202020 });
    expect(defaults(t)).toEqual({
      cellFg: 0xcccccc,
      cellBg: 0x202020,
      osc10: '\x1b]10;rgb:cccc/cccc/cccc\x07',
      osc11: '\x1b]11;rgb:2020/2020/2020\x07',
    });
    t.free();
  });

  test('without theme colours still applies OSC 11 and DECSCNM', () => {
    for (const config of [undefined, { scrollbackLines: 1000 }]) {
      const t = engine.createTerminal(10, 3, config);
      expect(defaults(t)).toEqual({
        cellFg: 0xcccccc,
        cellBg: 0,
        osc10: '\x1b]10;rgb:cccc/cccc/cccc\x07',
        osc11: '\x1b]11;rgb:0000/0000/0000\x07',
      });
      t.write('\x1b]11;rgb:20/40/60\x1b\\');
      t.update();
      expect(bgRgb((screenCells(t, 0) ?? [])[0])).toBe(0x204060);
      t.write('\x1b]111\x1b\\\x1b[?5h');
      t.update();
      expect(bgRgb((screenCells(t, 0) ?? [])[0])).toBe(0xcccccc);
      expect(rgb((screenCells(t, 0) ?? [])[0])).toBe(0);
      t.free();
    }
  });
});

describe('engine: scrollback in lines (ADR 046)', () => {
  /** Writes `n` numbered lines and returns how many scrollback rows the terminal kept. */
  function keep(config: object | undefined, n: number, cols = 80): number {
    const t = engine.createTerminal(cols, 24, config);
    let chunk = '';
    for (let i = 0; i < n; i++) {
      chunk += `line ${i}\r\n`;
      if (chunk.length > 1 << 20) {
        t.write(chunk);
        chunk = '';
      }
    }
    t.write(chunk);
    t.update();
    const kept = t.getScrollbackLength();
    t.free();
    return kept;
  }

  test('keeps about scrollbackLines lines, a page at most under', () => {
    const kept = keep({ scrollbackLines: 10000 }, 15000);
    expect(kept).toBeGreaterThan(9000);
    expect(kept).toBeLessThanOrEqual(10000 + 200);
  });

  test('scrollbackLines 0 removes the line limit', () => {
    expect(keep({ scrollbackLines: 0 }, 20000)).toBe(20000 - 24 + 1);
  });

  test('without scrollbackLines keeps the default 10,000 lines', () => {
    for (const config of [undefined, THEME]) {
      const kept = keep(config, 15000);
      expect(kept).toBeGreaterThan(9000);
      expect(kept).toBeLessThanOrEqual(10000 + 200);
    }
  });
});
