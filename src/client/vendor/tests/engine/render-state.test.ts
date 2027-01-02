import { beforeAll, describe, expect, test } from 'bun:test';
import { CellFlags, DirtyState } from '../../engine/cell-types';
import type { EngineTerminal, TerminalEngine } from '../../engine/engine-types';
import { screenCells, screenText } from '../support/engine-rows';
import { BG, BLUE, bgRgb, FG, RED, rgb, rowText, THEME } from '../support/terminal-text';
import { loadEngine } from '../support/wasm';

// The screen as the engine gives it (ADR 042, ADR 061): cells decoded from its render state,
// the dirty rows, and the once-per-generation refresh, through the facade and directly.

let engine: TerminalEngine;

beforeAll(async () => {
  engine = await loadEngine();
});

function term(cols = 40, rows = 10, config: object = THEME): EngineTerminal {
  return engine.createTerminal(cols, rows, config);
}

describe('render state: cells', () => {
  test('reads 16-colour, 256-colour and truecolor foregrounds and backgrounds', () => {
    const t = term();
    t.write(
      '\x1b[31mA\x1b[0m\x1b[38;5;208mB\x1b[0m\x1b[38;2;10;20;30;48;2;200;100;50mC\x1b[0m' +
        '\x1b[44mD\x1b[0mE\x1b[48;5;21m  \x1b[0m',
    );
    const line = screenCells(t, 0);
    expect(line).not.toBeNull();
    const [a, b, c, d, e, f] = line ?? [];
    expect(rgb(a)).toBe(RED);
    expect(bgRgb(a)).toBe(BG);
    expect(rgb(b)).toBe(0xff8700);
    expect(rgb(c)).toBe(0x0a141e);
    expect(bgRgb(c)).toBe(0xc86432);
    expect(bgRgb(d)).toBe(BLUE);
    expect(rgb(d)).toBe(FG);
    expect(rgb(e)).toBe(FG);
    expect(bgRgb(e)).toBe(BG);
    // Spaces written with a 256-colour background.
    expect(f.codepoint).toBe(0x20);
    expect(bgRgb(f)).toBe(0x0000ff);
    t.free();
  });

  test('reads bold, italic, underline, strikethrough, inverse, faint, blink and invisible', () => {
    const t = term();
    t.write(
      '\x1b[1mA\x1b[0m\x1b[3mB\x1b[0m\x1b[4mC\x1b[0m\x1b[9mD\x1b[0m\x1b[7mE\x1b[0m' +
        '\x1b[2mF\x1b[0m\x1b[5mG\x1b[0m\x1b[8mH\x1b[0m\x1b[1;3;4;7mI\x1b[0mJ',
    );
    const flags = (screenCells(t, 0) ?? []).slice(0, 10).map((c) => c.flags);
    expect(flags).toEqual([
      CellFlags.BOLD,
      CellFlags.ITALIC,
      CellFlags.UNDERLINE,
      CellFlags.STRIKETHROUGH,
      CellFlags.INVERSE,
      CellFlags.FAINT,
      CellFlags.BLINK,
      CellFlags.INVISIBLE,
      CellFlags.BOLD | CellFlags.ITALIC | CellFlags.UNDERLINE | CellFlags.INVERSE,
      0,
    ]);
    t.free();
  });

  test('reads wide CJK, emoji, VS16 and combining marks as graphemes', () => {
    const t = term();
    t.write('你好|😀|❤️|é|👨‍👩‍👧');
    const line = screenCells(t, 0) ?? [];
    expect(line.slice(0, 5).map((c) => c.width)).toEqual([2, 0, 2, 0, 1]);
    expect(String.fromCodePoint(line[0].codepoint)).toBe('你');
    expect(line[5].width).toBe(2);
    expect(String.fromCodePoint(line[5].codepoint)).toBe('😀');
    // VS16 makes the heart wide (mode 2027 on by default).
    expect(line[8].width).toBe(2);
    expect(line[8].grapheme_len).toBe(1);
    expect(screenText(t, 0, 8)).toBe('❤️');
    expect(line[11].grapheme_len).toBe(1);
    expect(screenText(t, 0, 11)).toBe('é');
    expect([...screenText(t, 0, 11)].map((c) => c.codePointAt(0))).toEqual([0x65, 0x301]);
    expect(screenText(t, 0, 13)).toBe('👨‍👩‍👧');
    expect(line[13].width).toBe(2);
    expect(rowText(t, 0)).toBe('你好|😀|❤️|é|👨‍👩‍👧');
    t.free();
  });
});

describe('render state: dirty rows and colours', () => {
  test('keeps row dirt until clearDirty and only marks changed rows', () => {
    const t = term(20, 5);
    t.write('one\r\ntwo\r\nthree');
    t.update();
    t.clearDirty();
    expect(t.update()).toBe(DirtyState.NONE);
    t.write('\x1b[2;1HTWO');
    expect(t.update()).toBe(DirtyState.PARTIAL);
    expect(t.update()).toBe(DirtyState.PARTIAL);
    expect(t.isRowDirty(1)).toBe(true);
    expect(t.isRowDirty(0)).toBe(false);
    expect(t.isRowDirty(3)).toBe(false);
    expect(rowText(t, 1)).toBe('TWO');
    t.clearDirty();
    expect(t.isRowDirty(1)).toBe(false);
    t.write('\x1b[?1049h');
    expect(t.needsFullRedraw()).toBe(true);
    t.free();
  });

  // Ghostty marks no row dirty when only the default colours change; the engine bakes
  // them into every cell, so it must redecode every row itself.
  const everyCell = (t: EngineTerminal, rows: number, f: (c: never) => number) =>
    Array.from({ length: rows }, (_, y) => (screenCells(t, y) ?? []).map((c) => f(c as never)));

  test('recolours every row when OSC 10/11 change only the default colours', () => {
    const t = term(10, 3);
    t.write('a\r\nb\r\nc');
    t.update();
    t.clearDirty();
    t.write('\x1b]11;rgb:44/55/66\x1b\\');
    expect(t.update()).toBe(DirtyState.FULL);
    for (let y = 0; y < 3; y++) expect(t.isRowDirty(y)).toBe(true);
    expect(everyCell(t, 3, bgRgb).flat()).toEqual(Array(30).fill(0x445566));
    t.clearDirty();
    t.write('\x1b]10;rgb:11/22/33\x1b\\');
    expect(t.update()).toBe(DirtyState.FULL);
    expect(everyCell(t, 3, rgb).flat()).toEqual(Array(30).fill(0x112233));
    t.write('\x1b[1;1HX');
    t.update();
    expect(everyCell(t, 3, bgRgb).flat()).toEqual(Array(30).fill(0x445566));
    t.clearDirty();
    t.write('\x1b]111\x1b\\\x1b]110\x1b\\');
    t.update();
    expect(everyCell(t, 3, bgRgb).flat()).toEqual(Array(30).fill(BG));
    expect(everyCell(t, 3, rgb).flat()).toEqual(Array(30).fill(FG));
    t.free();
  });

  test('recolours every row on DECSCNM (?5h / ?5l)', () => {
    const t = term(10, 3);
    t.write('a\r\nb\r\nc');
    t.update();
    t.clearDirty();
    t.write('\x1b[?5h');
    expect(t.update()).toBe(DirtyState.FULL);
    expect(everyCell(t, 3, bgRgb).flat()).toEqual(Array(30).fill(FG));
    t.clearDirty();
    t.write('\x1b[2;1HB');
    t.update();
    expect(everyCell(t, 3, bgRgb).flat()).toEqual(Array(30).fill(FG));
    t.clearDirty();
    t.write('\x1b[?5l');
    expect(t.update()).toBe(DirtyState.FULL);
    expect(everyCell(t, 3, bgRgb).flat()).toEqual(Array(30).fill(BG));
    expect(everyCell(t, 3, rgb).flat()).toEqual(Array(30).fill(FG));
    t.free();
  });
});

describe('kitty placeholder cells (ADR 075)', () => {
  const P = '\u{10eeee}';
  const cell = (col: number, fg: number, underline: number, marks = '') => ({
    col,
    fg,
    underline,
    text: P + marks,
  });

  test('keep their marks, and the foreground and underline colours as they were set', () => {
    const t = term();
    t.write(
      `ab\x1b[38;5;42;58:5:7m${P}\u0305\u030d${P}\x1b[0m${P}` +
        `\x1b[38;2;1;2;3;58:2::4:5:6m${P}\u0305\u0305\u030e\x1b[0m`,
    );
    expect(t.placeholderCells(0)).toEqual([
      cell(2, 42, 7, '\u0305\u030d'),
      cell(3, 42, 7),
      cell(4, 0, 0),
      cell(5, 0x010203, 0x040506, '\u0305\u0305\u030e'),
    ]);
    expect(screenCells(t, 0)?.[2].width).toBe(1);
    t.free();
  });

  test('a palette change leaves the index alone', () => {
    const t = term();
    t.write(`\x1b[38;5;42m${P}\x1b]4;42;#123456\x1b\\`);
    expect(t.placeholderCells(0)).toEqual([cell(0, 42, 0)]);
    t.free();
  });

  test('rows are screen rows, through the scrollback, an overwrite and a resize', () => {
    const t = term(10, 3);
    t.write(`${P}\r\n\r\n\r\n${P}`);
    expect([0, 1, 2, 3].map((row) => t.placeholderCells(row)?.length ?? 0)).toEqual([1, 0, 0, 1]);
    expect(t.placeholderCells(-1)).toBeNull();
    expect(t.placeholderCells(4)).toBeNull();
    const version = t.contentVersion;
    t.write('\rx');
    expect(t.contentVersion).not.toBe(version);
    expect(t.placeholderCells(3)).toBeNull();
    t.resize(5, 3);
    expect(t.placeholderCells(0)).toEqual([cell(0, 0, 0)]);
    t.free();
  });
});
