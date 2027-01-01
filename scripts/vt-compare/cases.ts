// What is asked of both engines after the same bytes: replies, selection, search, prompt
// marks, mouse, paste, effects, cursor, reflow and followed rows (constants, ADR 079). The
// names are what the report and its test show.

import type { GhosttyTerminal } from '../../src/client/vendor/ghostty-web';
import type { Case } from './differences';
import { allText } from './engines';
import { MOUSE_CASES } from './mouse-cases';

const QUERIES = [
  '\x1b[c',
  '\x1b[>c',
  '\x1b[=c',
  '\x1bZ',
  '\x1b[5n',
  '\x1b[6n',
  '\x1b[?6n',
  '\x1b[>q',
  '\x1b[14t',
  '\x1b[14;2t',
  '\x1b[16t',
  '\x1b[18t',
  '\x1b[19t',
  '\x1b[21t',
  '\x1b[?996n',
  '\x1b]4;1;?\x07',
  '\x1b]10;?\x1b\\',
  '\x1b]11;?\x07',
  '\x1b]12;?\x07',
  '\x1b]21;foreground=?\x1b\\',
  '\x1b[?u',
  '\x1b[?4m',
  '\x1bP$qm\x1b\\',
  '\x1bP$q q\x1b\\',
  '\x1bP$qr\x1b\\',
  '\x1bP+q544e\x1b\\',
  '\x1bP+q524742\x1b\\',
  '\x1b[x',
  '\x05',
  '\x1b[?2048h',
  '\x1b]52;c;?\x07',
];
const DEC_MODES = [
  1, 5, 6, 7, 9, 12, 25, 45, 47, 66, 69, 1000, 1002, 1003, 1004, 1005, 1006, 1007, 1015, 1016, 1035,
  1036, 1047, 1048, 1049, 2004, 2026, 2027, 2031, 2048, 5522, 9001,
];
const ANSI_MODES = [2, 4, 12, 20];

const PARAGRAPH = [
  'The quick (brown) fox-jumps over "the lazy" dog: foo_bar/baz.txt http://a.b/c?d=e end',
  '  indented line   ',
  '',
  '한국어 世界 word',
  '',
].join('\r\n');
const LINES = Array.from({ length: 60 }, (_, i) => `line ${i} Foo bar ${i % 7} baz`).join('\r\n');
const PROMPT = '\x1b]133;A\x07$ \x1b]133;B\x07';
const command = (typed: string, output: string) =>
  `${PROMPT}${typed}\r\n\x1b]133;C\x07${output}\x1b]133;D;0\x07`;
const SESSION = command('ls', 'a\r\nb\r\n') + command('pwd', '/home\r\n') + PROMPT;
const LONG_SESSION =
  Array.from({ length: 8 }, (_, i) => command(`c${i}`, 'o\r\n'.repeat(5))).join('') + PROMPT;

const queries: Case[] = [
  ...QUERIES,
  ...DEC_MODES.map((mode) => `\x1b[?${mode}$p`),
  ...ANSI_MODES.map((mode) => `\x1b[${mode}$p`),
].map((input) => ({
  name: `query ${JSON.stringify(input)}`,
  input,
  ask: (term) => term.readResponse(),
}));

const CELLS = [
  [0, 5],
  [0, 11],
  [0, 20],
  [0, 39],
  [1, 0],
  [1, 30],
  [3, 3],
  [4, 0],
  [4, 5],
  [5, 1],
  [5, 8],
];
const selection: Case[] = [
  ...CELLS.flatMap(([row, col]): Case[] => [
    { name: `word ${row},${col}`, input: PARAGRAPH, ask: (t) => t.selectWord({ row, col }) },
    { name: `line ${row},${col}`, input: PARAGRAPH, ask: (t) => t.selectLine({ row, col }) },
  ]),
  ...[
    [0, 0, 6, 39],
    [1, 3, 5, 4],
    [5, 2, 0, 30],
  ].map(
    ([r0, c0, r1, c1]): Case => ({
      name: `text ${r0},${c0} to ${r1},${c1}`,
      input: PARAGRAPH,
      ask: (t) => t.selectionText({ row: r0, col: c0 }, { row: r1, col: c1 }),
    }),
  ),
];

/** A whole search: its matches, and where next, next and previous go. */
const find = (needle: string) => (term: GhosttyTerminal) => {
  term.setSearch(needle);
  for (let i = 0; i < 50 && term.searchStep(20); i++);
  const walk = (['next', 'next', 'previous'] as const).map((to) => [
    term.searchSelect(to),
    term.searchSelectedMatch(),
  ]);
  return [[...term.searchMatches()], term.searchState().total, walk];
};
const search: Case[] = [
  ...['foo', 'line 5', 'nothing', '世界', 'bar 3', 'e'].map((needle) => [needle, LINES]),
  ...['baz.txt http', '世界', 'e'].map((needle) => [needle, PARAGRAPH]),
].map(([needle, input]) => ({
  name: `search ${needle} in ${input === LINES ? 'lines' : 'wrapped text'}`,
  input,
  ask: find(needle),
}));

const prompts: Case[] = [
  { name: 'at a prompt', input: SESSION, ask: (t) => t.cursorAtPrompt() },
  {
    name: 'a command runs',
    input: `${SESSION}x\r\n\x1b]133;C\x07`,
    ask: (t) => t.cursorAtPrompt(),
  },
  { name: 'no marks', input: 'a', ask: (t) => t.cursorAtPrompt() },
  ...[0, 1, 2, 3, 4, 5].map(
    (row): Case => ({
      name: `output at ${row}`,
      input: SESSION,
      ask: (t) => t.selectOutput({ row, col: 0 }),
    }),
  ),
  ...[-1, -2, -9, 1, 2].flatMap((delta) =>
    [0, 13, 38].map(
      (top): Case => ({
        name: `jump ${delta} from ${top}`,
        input: LONG_SESSION,
        ask: (t) => t.promptJumpRow(top, delta),
      }),
    ),
  ),
];

const input: Case[] = [
  ...['plain', 'a\nb', 'a\r\nb', 'x\x1b[201~y\x03', '世界', '世界\u0085z'].flatMap((text) =>
    ['', '\x1b[?2004h'].map(
      (mode): Case => ({
        name: `paste ${JSON.stringify(text)}${mode ? ' bracketed' : ''}`,
        input: mode,
        ask: (t) => {
          t.paste(text);
          return t.readResponse();
        },
      }),
    ),
  ),
  ...[true, false].map(
    (on): Case => ({ name: `focus ${on}`, input: '\x1b[?1004h', ask: (t) => t.encodeFocus(on) }),
  ),
];

const effects: Case[] = Object.entries({
  title: '\x1b]2;hi 世\x07\x07',
  'OSC 52': '\x1b]52;c;aGVsbG8=\x07',
  'OSC 52 without padding': '\x1b]52;c;aGVsbG8\x07',
  'OSC 52 that clears': '\x1b]52;c;\x07',
  'OSC 52 to the primary selection': '\x1b]52;p;aGVsbG8=\x07',
  'OSC 9': '\x1b]9;done\x07',
  'OSC 9;4': '\x1b]9;4\x07',
  'OSC 777': '\x1b]777;notify;T;B\x07',
  'OSC 1337 Copy': '\x1b]1337;Copy=:aGVsbG8=\x07',
}).map(([name, bytes]) => ({ name, input: bytes, ask: (t) => t.readEffects() }));

const screen: Case[] = [
  ...Object.entries({
    'cursor 5': '\x1b[5 q',
    'cursor 4': '\x1b[4 q',
    'cursor default': '\x1b[3 q\x1b[0 q',
    'cursor after a reset': 'abc\x1b[4 q\x1bc',
    'cursor hidden': '\x1b[?25l',
  }).map(([name, bytes]): Case => ({ name, input: bytes, ask: (t) => t.getCursor() })),
  ...Object.entries({
    'colours by number and name': '\x1b]11;#102030\x07\x1b]12;red\x07',
    'colours after a reset': '\x1b]11;#102030\x07\x1bc',
  }).map(([name, bytes]): Case => ({ name, input: bytes, ask: (t) => t.getColorOverrides() })),
  {
    name: 'links',
    input: '\x1b]8;;http://x.y\x07ab\x1b]8;;\x07c',
    ask: (t) => [0, 1, 2].map((col) => t.getHyperlinkUri(0, col)),
  },
  { name: 'scrollback erased', input: `${LINES}\x1b[3J`, ask: allText },
  { name: 'screen cleared', input: `${LINES}\x1b[2J`, ask: allText },
  { name: 'scrolling margins', input: `\x1b[3;6r${LINES}`, ask: allText },
  { name: 'CSI T', input: 'one\r\ntwo\x1b[T', ask: allText },
  ...['S', 'L', 'M', 'P', '@', 'X', 'T'].map(
    (final): Case => ({
      name: `CSI 0 ${final}`,
      input: `one\r\ntwo\r\nthree\x1b[2;2H\x1b[0${final}`,
      ask: (t) => [allText(t), t.getCursor(), t.getScrollbackLength()],
    }),
  ),
  { name: 'synchronized', input: '\x1b[?2026hx', ask: (t) => t.getMode(2026) },
  ...['ab\x1b', 'ab\x1b[3', '\x1b]2;x', 'ok', '\xe4'].map(
    (bytes): Case => ({
      name: `up to ground after ${JSON.stringify(bytes)}`,
      input: bytes,
      ask: (t) => t.writeUntilGround(new TextEncoder().encode('1mzz\x07z')),
    }),
  ),
];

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
  {
    name: 'a pinned row that has left the scrollback',
    input: LINES,
    ask: (t) => {
      t.pinViewport(5);
      t.write('\r\nzz'.repeat(1200));
      return t.unpinViewport();
    },
  },
];

/** Every case, in the order of the report. */
export const CASES: Case[] = [
  ...queries,
  ...selection,
  ...search,
  ...prompts,
  ...MOUSE_CASES,
  ...input,
  ...effects,
  ...screen,
  ...resizes,
];
