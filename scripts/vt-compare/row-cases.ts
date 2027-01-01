// What is asked after rows have moved: a resize with its reflow, and a scrollback over its limit
// (constants, ADR 079).

import type { GhosttyTerminal } from '../../src/client/vendor/ghostty-web';
import { command, LINES, PARAGRAPH, PROMPT, SESSION } from './case-text';
import { bothWays, type Case } from './differences';
import { allText } from './engines';

const resizes: Case[] = [
  ...[
    [20, 10],
    [60, 10],
    [40, 5],
    [40, 20],
    [13, 30],
  ].flatMap(([cols, rows]) =>
    [
      ['text', `${PARAGRAPH}${LINES}`],
      ['a prompt', `${SESSION}some typed text here`],
    ].map(
      ([what, bytes]): Case => ({
        name: `${what} at ${cols}x${rows}`,
        input: bytes,
        ask: (t) => {
          t.resize(cols, rows);
          return [allText(t), t.getCursor()];
        },
      }),
    ),
  ),
  {
    name: 'a cleared screen after a long line, made wider',
    input: 'word '.repeat(44),
    size: [40, 12],
    ask: (t) => {
      t.resize(44, 4);
      t.write('\x1b[H\x1b[2J');
      t.resize(63, 23);
      return [allText(t), t.getCursor()];
    },
  },
  {
    name: 'a saved cursor below the text, made shorter',
    input: '\x1b[20;24H\x1b7\x1b[H\x1b[2Jtext',
    ask: (t) => {
      t.resize(36, 6);
      return [allText(t), t.getCursor()];
    },
  },
  {
    name: 'a followed row after a resize',
    input: LINES,
    ask: (t) => {
      const ref = t.trackRow(20);
      t.resize(20, 10);
      return t.untrackRow(ref);
    },
  },
];

/** A session of several times the limit of the scrollback, each command with a name. */
const OVER_THE_LIMIT = Array.from({ length: 300 }, (_, i) =>
  command(`cmd${i}`, `out of ${i}\r\n`.repeat(50)),
).join('');
/** The text of a row, counted from the oldest; the two engines hold different numbers of rows. */
const rowText = (t: GhosttyTerminal, row: number | null) =>
  row === null ? null : allText(t).split('\n')[row];
const afterTheLimit: Case[] = [
  {
    name: 'a pinned row that has left the scrollback',
    input: LINES,
    ask: (t) => {
      t.pinViewport(5);
      t.write('\r\nzz'.repeat(1200));
      return t.unpinViewport();
    },
  },
  {
    name: 'jumps to prompts after the scrollback was full',
    input: OVER_THE_LIMIT + PROMPT,
    ask: (t) =>
      [-1, -2, -3, -10, -40].map((delta) =>
        rowText(t, t.promptJumpRow(t.getScrollbackLength(), delta)),
      ),
  },
  {
    name: 'the output of a command after the scrollback was full',
    input: OVER_THE_LIMIT + PROMPT,
    ask: (t) => {
      const range = t.selectOutput({ row: t.getScrollbackLength() - 60, col: 0 });
      return range && t.selectionText(range.start, range.end);
    },
  },
  {
    name: 'a followed row while the scrollback gets full',
    input: OVER_THE_LIMIT,
    ask: (t) => {
      const ref = t.trackRow(t.getScrollbackLength() - 20);
      t.write(OVER_THE_LIMIT.slice(0, OVER_THE_LIMIT.length / 20));
      return rowText(t, t.untrackRow(ref));
    },
  },
  {
    name: 'a match of a search after the scrollback was full',
    input: OVER_THE_LIMIT,
    ask: (t) => {
      t.setSearch('cmd290');
      for (let i = 0; i < 1000 && t.searchStep(100); i++);
      t.searchSelect('next');
      const match = t.searchSelectedMatch();
      return [t.searchState().total, match && rowText(t, match.start.row)];
    },
  },
];

export const ROW_CASES: Case[] = [...bothWays(resizes), ...afterTheLimit];
