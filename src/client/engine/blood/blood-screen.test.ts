import { describe, expect, test } from 'bun:test';
import { askBoth } from '../../test-support/engine-pair';
import { screenCells, screenText } from '../../test-support/engine-rows';
import { loadEngine } from '../../test-support/wasm';
import { DirtyState } from '../cell-types';
import type { EngineTerminal } from '../engine-types';

const PLACEHOLDER = '\u{10eeee}';

/** All cells of the screen and the scrollback, with their texts. */
function allCells(term: EngineTerminal) {
  const history = term.getScrollbackLength();
  const rows: unknown[] = [];
  for (let y = 0; y < history + term.rows; y++) {
    const line = y < history ? term.rowAt(y)?.cells : screenCells(term, y - history);
    rows.push(
      line?.map((cell, x) => {
        const text = y < history ? term.rowAt(y)?.grapheme(x) : screenText(term, y - history, x);
        const { hyperlink_id, ...rest } = cell;
        return { ...rest, linked: hyperlink_id !== 0, text };
      }),
    );
  }
  return rows;
}

const OUTPUTS: Record<string, string> = {
  'every text style': [1, 2, 3, 4, 5, 7, 8, 9].map((n) => `\x1b[${n}mx\x1b[0m`).join(''),
  'colours of each kind':
    '\x1b[31ma\x1b[92mb\x1b[38;5;208mc\x1b[48;2;1;2;3md\x1b[7me\x1b[0m\x1b[44m \x1b[K\x1b[0m',
  'bold in an ANSI colour': '\x1b[1;34mbold\x1b[0m',
  'wide, joined and combined characters': '世界 👩‍👩‍👧 e\u0301 🇫🇷 ✈️\r\n한국어',
  'rows in the scrollback': Array.from({ length: 12 }, (_, i) => `\x1b[3${i % 8}mrow ${i}`).join(
    '\r\n',
  ),
  links: '\x1b]8;;https://a.example\x07one\x1b]8;;\x07 two',
  'the whole screen inverted': '\x1b[?5hab',
};

describe('cells as Ghostty has them', () => {
  test.each(Object.entries(OUTPUTS))('%s', async (_, output) => {
    const { blood, ghostty } = await askBoth((term) => {
      term.write(output);
      return allCells(term);
    });
    expect(blood).toEqual(ghostty);
  });

  test('image placeholders with their colours and marks', async () => {
    const { blood, ghostty } = await askBoth((term) => {
      term.write(`\x1b[38;5;42m\x1b[58;5;7m${PLACEHOLDER}\u0305\u030d${PLACEHOLDER}\x1b[0m ab\r\n`);
      term.write(`\x1b[38;2;1;2;3m${PLACEHOLDER}\x1b[0m${'\r\n'.repeat(6)}`);
      return Array.from({ length: 8 }, (_, row) => term.placeholderCells(row));
    });
    expect(blood).toEqual(ghostty);
    expect(blood.flat().filter(Boolean)).toHaveLength(3);
  });
});

describe('the Blood screen', () => {
  const terminal = async () =>
    (await loadEngine()).createTerminal(10, 3, { fgColor: 1, bgColor: 2 });

  test('marks only the rows that changed', async () => {
    const term = await terminal();
    expect(term.update()).toBe(DirtyState.FULL);
    term.clearDirty();
    expect(term.update()).toBe(DirtyState.NONE);
    term.write('\x1b[2;1Hx');
    expect(term.update()).toBe(DirtyState.PARTIAL);
    expect(term.isRowDirty(1)).toBe(true);
    expect(term.isRowDirty(2)).toBe(false);
  });

  test('is all dirty after another screen, colours or a resize', async () => {
    const term = await terminal();
    for (const change of [
      () => term.write('\x1b[?1049h'),
      () => term.write('\x1b]11;#123456\x07'),
      () => term.write('\x1b]4;1;#123456\x07'),
      () => term.setColors({ fgColor: 5 }),
      () => term.resize(12, 4),
    ]) {
      term.update();
      term.clearDirty();
      change();
      expect(term.update()).toBe(DirtyState.FULL);
    }
  });

  // The renderer keeps the rows it drew while there is no full redraw (ADR 043)
  test('is all dirty after the lines moved into or out of the scrollback', async () => {
    const term = await terminal();
    for (const change of ['\x1b[3H\n', '\x1b[1;2r\x1b[2H\n\x1b[r', '\x1b[2S', '\x1b[3J']) {
      term.write('\r\n\n\n');
      term.update();
      term.clearDirty();
      const history = term.getScrollbackLength();
      term.write(change);
      expect(term.getScrollbackLength()).not.toBe(history);
      expect(term.needsFullRedraw()).toBe(true);
    }
  });

  test('a change of the first row can reach the end of the row above', async () => {
    const term = await terminal();
    // The wide character does not fit the first row, and wraps
    term.write('\x1b[41m123456789中\x1b[0m\r\n\n');
    const end = () => ({ ...term.rowAt(0)?.cells[9] });
    expect([term.getScrollbackLength(), end().width]).toEqual([1, 0]);
    term.clearDirty();
    term.write('\x1b[Hx');
    expect([term.needsFullRedraw(), term.isRowDirty(0), end().width]).toEqual([false, true, 1]);
  });

  test('tells a colour a program set from a configured one, and keeps the object', async () => {
    const term = await terminal();
    const none = term.getColorOverrides();
    expect(none).toEqual({ foreground: null, background: null, cursor: null });
    term.write('x');
    expect(term.getColorOverrides()).toBe(none);
    term.write('\x1b]12;#010203\x07');
    expect(term.getColorOverrides().cursor).toBe(0x010203);
  });

  test('reads a long scrollback in any order', async () => {
    const term = await terminal();
    term.write(Array.from({ length: 5000 }, (_, i) => `n${i}`).join('\r\n'));
    for (const row of [0, 4990, 2500, 0]) {
      expect(term.rowAt(row)?.grapheme(1)).toBe(String(row)[0]);
    }
    expect(term.rowAt(-1)).toBeNull();
    expect(screenCells(term, 2)).not.toBeNull();
    expect(screenCells(term, 3)).toBeNull();
  });
});
