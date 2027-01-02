// The scenarios that are not questions (util, ADR 079): recordings of real programs, and what
// random runs have found, each in its shortest form. To add one, write its steps here: output
// and new sizes. After every step everything the terminal holds is compared.

import fs from 'node:fs';
import path from 'node:path';
import { bothWays, type Case, type Step } from './differences';

const FIXTURES = path.resolve(import.meta.dir, '../../src/client/test-support/fixtures');
const RECORDED_AT = [120, 40] as const;
const PIECES = 20;

/** A recording in pieces, and then the window in other sizes. */
function recording(file: string): Case {
  const bytes = new Uint8Array(fs.readFileSync(path.join(FIXTURES, file)));
  const size = Math.ceil(bytes.length / PIECES);
  const input: Step[] = Array.from({ length: PIECES }, (_, i) =>
    bytes.subarray(i * size, (i + 1) * size),
  );
  input.push([80, 24], [40, 12], [132, 50], [120, 40]);
  return { name: `recorded ${path.basename(file, '.bin')}`, size: RECORDED_AT, input };
}

const A = '\x1b]133;A\x07';
const B = '\x1b]133;B\x07';
const C = '\x1b]133;C\x07';
const FOUND: Record<string, readonly Step[]> = {
  // Resizes
  'the saved cursor below the text, then a shorter window': [
    'one\r\n\x1b[10;8H\x1b7\x1b[5;20H',
    [40, 5],
  ],
  'the cursor right of a narrower window, then output': ['\x1b[9;30H', [11, 7], '\r\nx', [28, 18]],
  'a long line over a cleared screen, then a wider window': [
    'word '.repeat(20),
    '\r\n\r\n',
    [20, 4],
    '\x1b[H\x1b[2J',
    [60, 10],
  ],
  'a long line over the top edge, a taller window, then a wider and shorter one': [
    `${'word '.repeat(13)}${'\r\n'.repeat(9)}`,
    [50, 14],
    [60, 11],
  ],
  'a long line over the top edge, then a wider and taller window': [
    'word '.repeat(20),
    '\r\n'.repeat(8),
    [60, 14],
  ],
  'a background colour that is on, then a taller window': [
    `${'line\r\n'.repeat(12)}\x1b[44m`,
    [40, 16],
  ],
  'a list of files that a narrower window folds': ['a  b  c\r\n'.repeat(30), [20, 10], [60, 10]],
  'a prompt typed over two rows, then a wider window': [
    `${A}$ ${B}${'typed '.repeat(9)}`,
    [70, 10],
  ],
  // Prompts
  'a prompt over a wrapped row': [`${'typed '.repeat(9)}\r${A}`],
  'Ctrl+L at a prompt': [`out\r\n${A}$ ${B}ls`, `\x1b[H\x1b[2J${A}$ ${B}`, [30, 8]],
  'clear as a command': [`out\r\n${A}$ ${B}clear\r\n${C}`, '\x1b[H\x1b[2J\x1b[3J', `${A}$ ${B}`],
  'an erased scrollback at a prompt': [`${'x\r\n'.repeat(30)}${A}$ ${B}`, '\x1b[3J'],
  'a reset, a prompt, then a narrower window': [`\x1bc${A}$ ${B}ls`, [20, 10]],
  'output in the row of a prompt': [`${A}$ ${B}\r${C}out${'\r\n'.repeat(12)}`],
  'a line inserted above a prompt': [
    `x\r\n${A}$ ${B}\x1b[H\x1b[L\x1b[5;1H${C}${'\r\n'.repeat(12)}`,
  ],
  'a clear by a command, and the next prompts': [
    `x\r\n${A}$ ${B}ls\r\n${C}out\r\n${A}$ ${B}clear\r\n${C}`,
    `\x1b[H\x1b[2J${A}$ ${B}`,
    `ls\r\n${C}${'out\r\n'.repeat(12)}${A}$ ${B}`,
  ],
  // Characters
  'a repeat of more than two screens': ['a\x1b[999b'],
  'half of a flag': ['🇫'],
  'a family without mode 2027': ['\x1b[?2027l👩‍👩‍👧x'],
  'a wide character at the edge without wrapping': [`\x1b[?7l${'x'.repeat(39)}漢`],
  'a link before a wide character that wraps': [`\x1b]8;;http://a.b/c\x07${'x'.repeat(39)}漢`],
  'a joiner at the edge': [`${'x'.repeat(40)}\u200dy`],
  'vowel signs': ['नमस्ते हि की को தமிழ் கொ বি কো\r\nน้ำ ນ້ຳ កា မြ ਕੀ કો କି కూ ಕಿ മലയാളം සිං'],
  'an Indic cluster': ['क्षि x'],
  'an Indic cluster of one cell': ['ক্ষ క్ష ക്ഷ x'],
  'output over a vowel sign': ['कीx\x1b[1;2Hy'],
  'a vowel sign over the edge': [`${'x'.repeat(39)}कीy`],
  // Sequences
  'a screen scrolled away (ED 22)': ['one\r\ntwo\x1b[22Jx'],
  'the other screen scrolled away (ED 22)': ['\x1b[?1049h\x1b[Hone\r\ntwo\x1b[22Jx'],
  'a soft reset with an open link': ['\x1b]8;;http://a.b/c\x07\x1b[!px'],
  'a soft reset at the edge': [`${'x'.repeat(40)}\x1b[!py`],
  'a tab back at the edge': [`${'x'.repeat(40)}\x1b[Zy`],
  'an alignment test in margins': ['\x1b[3;6r\x1b[?6h\x1b#8x'],
  'a restored cursor in other margins': ['\x1b[?6h\x1b[5;5H\x1b7\x1b[3;6r\x1b8x'],
  'tab stops cleared, and a wider window': ['\x1b[3g', [60, 10], 'a\tb\tc'],
  'tab stops cleared before the other screen': ['\x1b[3g\x1b[?1049h\x1b[Ha\tb'],
  'the wider of two mouse modes is set first': ['\x1b[?1003h\x1b[?1000h'],
  'one of two mouse modes is turned off': ['\x1b[?1002h\x1b[?1006h\x1b[?1000h\x1b[?1000l'],
  'the scrollback over its limit': [`${'x\r\n'.repeat(5600)}`],
  'the scrollback a little over its limit': ['x\r\n'.repeat(5120), 'y\r\n'.repeat(30)],
};

const recordings = fs.readdirSync(FIXTURES).filter((file) => file.endsWith('.bin'));

const scenarios: Case[] = [
  ...recordings.sort().map(recording),
  ...Object.entries(FOUND).map(([name, input]) => ({ name, input })),
  {
    name: 'a wrapped row at the top of the other screen, then a wider window',
    input: ['\x1b[?1049h', [20, 9], 'x'.repeat(21), [52, 20]],
    ask: (term) => term.isRowWrapped(1),
  },
];

const hasResize = ({ input }: Case) => Array.isArray(input) && input.some(Array.isArray);

export const SCENARIOS: Case[] = [
  ...bothWays(scenarios.filter(hasResize)),
  ...scenarios.filter((one) => !hasResize(one)),
];
