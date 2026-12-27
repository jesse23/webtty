import { afterEach, describe, expect, test } from 'bun:test';
import { openTerminal, rendererOf, type TerminalHarness } from '../support/terminal-harness';

// The app's colours through a whole Terminal (ADR 073): when the change is told, and the
// resets of the terminal itself.

let h: TerminalHarness | undefined;
afterEach(() => {
  h?.close();
  h = undefined;
});

const SET = '\x1b]11;#112233\x07';

/** An open terminal, and the backgrounds its renderer told so far. */
async function open() {
  h = await openTerminal({ theme: { background: '#1f2021' } });
  const told: (string | undefined)[] = [];
  rendererOf(h.term).appColors.onChange(({ background }) => told.push(background));
  return { ...h, told };
}

describe('the app colours of a Terminal', () => {
  test('are told on the frame that paints them, and never without a change', async () => {
    const { term, clock, told } = await open();
    term.write('plain \x1b[44mblue\x1b[0m');
    clock.frame();
    expect(told).toEqual([]);
    term.write(SET);
    expect(told).toEqual([]);
    clock.frame();
    clock.frame();
    expect(told).toEqual(['#112233']);
  });

  test('wait for the end of a synchronized update, with the rows', async () => {
    const { term, clock, told } = await open();
    term.write(`\x1b[?2026h${SET}`);
    clock.frame();
    expect(told).toEqual([]);
    term.write('\x1b[?2026l');
    clock.frame();
    expect(told).toEqual(['#112233']);
  });

  test('are gone after reset(), and a replay sets them again', async () => {
    const { term, clock, told } = await open();
    term.write(SET);
    clock.frame();
    term.reset();
    clock.frame();
    expect(told).toEqual(['#112233', undefined]);
    // A replay that holds a set and its reset leaves the theme
    term.write(`${SET}text\x1b]111\x07`);
    clock.frame();
    expect(told).toHaveLength(2);
    term.write(SET);
    clock.frame();
    expect(told).toHaveLength(3);
  });
});
