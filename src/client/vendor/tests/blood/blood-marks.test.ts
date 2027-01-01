import { describe, expect, test } from 'bun:test';
import { askBoth } from '../support/engine-pair';
import { loadEngine } from '../support/wasm';

const A = '\x1b]133;A\x07';
const B = '\x1b]133;B\x07';
const C = '\x1b]133;C\x07';
const D = '\x1b]133;D;0\x07';

describe('prompt marks as Ghostty has them', () => {
  test.each([
    ['no marks', 'text'],
    ['a prompt', `${A}$ `],
    ['typed text', `${A}$ ${B}ls`],
    ['typed text over two rows', `${A}$ ${B}${'x'.repeat(25)}`],
    ['a running command', `${A}$ ${B}ls\r\n${C}out`],
    ['a finished command', `${A}$ ${B}ls\r\n${C}out\r\n${D}`],
    ['the other screen', `${A}$ ${B}\x1b[?1049h`],
    ['a prompt that ends with C, still on its line', `${A}$ ${C}`],
    ['a prompt and an erased scrollback', `${A}$ ${B}${'\r\n'.repeat(9)}\x1b[3J`],
    ['a command after the cursor went up', `${A}$ ${B}ls\x1b[H\r\n${C}out`],
    ['a prompt that ends with C, and its output', `${A}$ ${C}ls\r\nout`],
  ])('cursorAtPrompt after %s', async (_, output) => {
    const { blood, ghostty } = await askBoth((term) => {
      term.write(output);
      return term.cursorAtPrompt();
    });
    expect(blood).toBe(ghostty);
  });
});

describe('a clear of the screen', () => {
  const CLEAR = '\x1b[H\x1b[2J';
  test.each([
    ['at a prompt, as Ctrl+L does', `out\r\n${A}$ ${B}typed${CLEAR}${A}$ ${B}`],
    ['twice at a prompt', `out\r\n${A}$ ${B}${CLEAR}${A}$ ${B}${CLEAR}`],
    ['with the cursor where it was', `out\r\n${A}$ ${B}ls\x1b[2J`],
    ['with completions below the prompt', `${A}$ ${B}l\r\na b\x1b[A${CLEAR}`],
    ['by a command', `${A}$ ${B}clear\r\n${C}${CLEAR}`],
    ['by a command that also erases the scrollback', `${A}$ ${B}clear\r\n${C}\x1b[3J${CLEAR}`],
    ['on the other screen', `${A}$ ${B}\x1b[?1049h${CLEAR}`],
    ['without marks', `out${CLEAR}`],
  ])('keeps in the scrollback what Ghostty keeps: %s', async (_, output) => {
    const { blood, ghostty } = await askBoth((term) => {
      term.write(output);
      const rows = Array.from({ length: term.getScrollbackLength() }, (_, row) =>
        Array.from({ length: term.cols }, (_, x) => term.getScrollbackGraphemeString(row, x)).join(
          '',
        ),
      );
      const { x, y } = term.getCursor();
      return { rows, x, y, prompt: term.cursorAtPrompt() };
    });
    expect(blood).toEqual(ghostty);
  });
});

describe('a jump to a prompt lands on the same text as in Ghostty', () => {
  const ran = (name: string) => `${A}$ ${B}${name}\r\n${C}out\r\n${D}`;
  const two = `start\r\n${ran('one')}${ran('two')}${A}$ ${B}`;
  test.each([
    ['after a clear by a command', `${two}clear\r\n${C}\x1b[H\x1b[2J`],
    ['after a clear with the other sequence', `${two}clear\r\n${C}\x1b[H\x1b[J`],
    ['after Ctrl+L', `${two}\x1b[H\x1b[2J`],
    ['after the rows above were erased', `${two}\x1b[4;1H\x1b[1J\x1b[8;1H`],
    ['after the rows below were erased', `${two}\x1b[4;1H\x1b[0J\x1b[8;1H`],
    ['after the completions were erased at a prompt', `${two}\r\na b\x1b[A\r\x1b[J$ three`],
    ['after the screen was scrolled away', `${two}\x1b[22J`],
    ['under a full-screen program', `${two}\x1b[?1049h\x1b[2J\x1b[?1049l`],
  ])('%s', async (_, output) => {
    const { blood, ghostty } = await askBoth(
      (term) => {
        term.write(`${output}${C}\r\nnew\r\n${ran('last')}${'\r\n'.repeat(term.rows)}`);
        const top = term.getScrollbackLength();
        return [-1, -2, -3, -4].map((delta) => {
          const row = term.promptJumpRow(top, delta);
          return Array.from({ length: term.cols }, (_, x) =>
            term.getScrollbackGraphemeString(row, x),
          ).join('');
        });
      },
      { rows: 8 },
    );
    expect(blood).toEqual(ghostty);
    expect(blood[0].trim()).toBe('$ last');
  });
});

describe('the Blood marks', () => {
  const session = Array.from({ length: 4 }, (_, i) => `${A}$ ${B}c${i}\r\n${C}o${i}\r\n\r\n${D}`);
  const terminal = async () => {
    const term = (await loadEngine()).createTerminal(20, 5);
    term.write(`${session.join('')}${A}$ `);
    return term;
  };

  test('jumps go from prompt to prompt, and no further than the first or the screen', async () => {
    const term = await terminal();
    expect(term.promptJumpRow(8, 0)).toBe(8);
    expect(term.promptJumpRow(8, -1)).toBe(6);
    expect(term.promptJumpRow(8, -99)).toBe(0);
    expect(term.promptJumpRow(0, 1)).toBe(3);
    expect(term.promptJumpRow(0, 99)).toBe(term.getScrollbackLength());
  });

  test('the output of a command is its text, and a prompt has none', async () => {
    const term = await terminal();
    expect(term.selectOutput({ row: 1, col: 5 })).toEqual({
      start: { row: 1, col: 0 },
      end: { row: 1, col: 1 },
    });
    expect(term.selectOutput({ row: 3, col: 0 })).toBeNull();
    expect(term.selectOutput({ row: 99, col: 0 })).toBeNull();
  });
});
