import { describe, expect, test } from 'bun:test';
import { askBoth } from '../../support/engine-pair';
import { loadBlood } from '../../support/wasm';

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
    ['a prompt that ends with C, and its output', `${A}$ ${C}ls\r\nout`],
  ])('cursorAtPrompt after %s', async (_, output) => {
    const { blood, ghostty } = await askBoth((term) => {
      term.write(output);
      return term.cursorAtPrompt();
    });
    expect(blood).toBe(ghostty);
  });
});

describe('the Blood marks', () => {
  const session = Array.from({ length: 4 }, (_, i) => `${A}$ ${B}c${i}\r\n${C}o${i}\r\n\r\n${D}`);
  const terminal = async () => {
    const term = (await loadBlood()).createTerminal(20, 5);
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
