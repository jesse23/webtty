// What is known to differ between Blood and the Ghostty of webtty 2 and accepted, each group with
// its reason (util, ADR 079). A difference that is not here fails the comparison, and one that is
// here and has gone is reported, so that the entry can go too.

import path from 'node:path';
import prints from './known-prints.json';
import type { Prints, RandomKind } from './parts';
import { runName } from './parts';

export interface KnownGroup {
  why: string;
  /** The names of cases, scenarios and random runs. */
  names: readonly string[];
}

/** How each listed difference looks, so that it cannot hide another one. */
export const PRINTS: Prints = prints;
/** Written by `bun run test:ab --full --accept`. */
export const PRINTS_FILE = path.join(import.meta.dir, 'known-prints.json');

const runs = (kind: RandomKind, seeds: readonly number[]) =>
  seeds.map((seed) => runName(kind, seed));

/** The same seeds with either setting of `resizePullScrollback`. */
const resized = (kind: 'resizes' | 'shell', seeds: readonly number[]) => [
  ...runs(kind, seeds),
  ...runs(`${kind}-unpulled`, seeds),
];
/** A case with a resize, and the same with `resizePullScrollback: false`. */
const both = (...names: string[]) =>
  names.flatMap((name) => [name, `${name}, the scrollback not pulled`]);

const asked = (...questions: string[]) =>
  questions.map((question) => `query ${JSON.stringify(question)}`);

export const KNOWN: readonly KnownGroup[] = [
  // What a user may notice, in plain words in docs/version-3.md
  {
    why: 'Blood leaves the text where it is when the window gets shorter and a saved cursor stands below the text. Ghostty scrolls the text away.',
    names: [
      ...both(
        'a saved cursor below the text, made shorter',
        'the saved cursor below the text, then a shorter window',
      ),
      ...resized(
        'resizes',
        [494, 1045, 1618, 1840, 1962, 2697, 3084, 3461, 4021, 4080, 4136, 4732, 5059],
      ),
      ...runs('resizes', [5038]),
    ],
  },
  {
    why: 'A long line was cut by a clear of the screen, and then the window got wider: Blood leaves its first part in the scrollback, Ghostty brings it back to the screen.',
    names: [
      'a cleared screen after a long line, made wider',
      'a long line over a cleared screen, then a wider window',
      ...runs('resizes', [754, 832, 1628, 1904, 2413, 2998, 3655]),
    ],
  },
  {
    why: 'The cursor stood on a blank right of the new, narrower window: Ghostty then joins new output to the row above, Blood does not.',
    names: [
      ...both('the cursor right of a narrower window, then output'),
      ...resized('resizes', [884, 1186, 2445, 2743, 3129, 4107, 4538, 5129, 5201, 5234]),
      ...runs('resizes-unpulled', [1384]),
      ...resized('shell', [1525, 4132]),
    ],
  },
  {
    why: 'Behind ConPTY (resizePullScrollback off), a window that gets wider and shorter at once while a long line goes over its top edge: Blood starts the screen a row lower, if there was room below the cursor.',
    names: [
      'a long line over the top edge, a taller window, then a wider and shorter one, the scrollback not pulled',
      ...runs('resizes-unpulled', [3525, 5686]),
      ...runs('shell-unpulled', [4298, 4609]),
    ],
  },
  {
    why: 'Ghostty gives a cluster of joined consonants two cells. In Blood it has the width of its parts, with a vowel sign three cells, and in Bengali, Telugu, Malayalam, Khmer and Burmese one.',
    names: ['an Indic cluster', 'an Indic cluster of one cell'],
  },
  {
    why: 'A letter in the last column whose vowel sign takes a cell goes to the next row in Ghostty. In Blood only the sign does.',
    names: ['a vowel sign over the edge'],
  },
  {
    why: 'Output over the cell of a vowel sign leaves the letter in Blood. Ghostty erases both.',
    names: ['output over a vowel sign'],
  },
  {
    why: 'A new width keeps the tab stops that a program has set or cleared, and each screen has its own. In Ghostty a new width sets them again, and the screens share them.',
    names: [
      ...both('tab stops cleared, and a wider window'),
      'tab stops cleared before the other screen',
    ],
  },
  {
    why: 'Of several mouse modes the widest counts in Blood, the last one set in Ghostty, where turning one off also turns all off.',
    names: ['the wider of two mouse modes is set first', 'one of two mouse modes is turned off'],
  },
  {
    why: 'Ghostty drops the scrollback in whole pages, so it can hold far less than configured; Blood holds the configured lines and up to 128 more.',
    names: [
      'the scrollback over its limit',
      'the scrollback a little over its limit',
      ...both('recorded seq'),
    ],
  },
  {
    why: 'Blood pastes one Enter for CRLF, Ghostty two; and the control U+0085 as a space.',
    names: ['paste "a\\r\\nb"', 'paste "世界\u0085z"', 'paste "世界\u0085z" bracketed'],
  },
  // What no known program depends on
  {
    why: 'The name of the terminal, and how a colour is written in OSC 21.',
    names: [...asked('\x1b[>q', '\x1b]21;foreground=?\x1b\\'), 'hostile text: Kitty colours'],
  },
  {
    why: 'Rare questions that Blood leaves without an answer, or answers as unknown.',
    names: [
      ...asked('\x1b[=c', '\x1bZ', '\x1b[?6n', '\x1b[19t', '\x1b[?45$p', '\x1b[?66$p'),
      ...asked('\x1b[?1035$p', '\x1b[?1036$p', '\x1b[?1048$p', '\x1b[2$p', '\x1b[12$p'),
      'hostile text: attributes and reports',
      'hostile text: modes and sizes',
    ],
  },
  {
    why: 'Blood answers where Ghostty is silent: the size in pixels, the cursor colour, an unknown DECRQSS.',
    names: [
      ...asked('\x1b[14;2t'),
      'hostile text: dynamic colours',
      'hostile text: DECRQSS',
      'endless: a DCS without an end',
    ],
  },
  {
    why: '0 counts as 1, as in xterm for all but T; Ghostty does nothing.',
    names: ['CSI 0 S', 'CSI 0 L', 'CSI 0 M', 'CSI 0 P', 'CSI 0 T'],
  },
  { why: 'Progress without a state is no notification in Blood.', names: ['OSC 9;4'] },
  {
    why: 'A new prompt over a wrapped row ends the wrap in Ghostty only, which a copy of both rows shows.',
    names: ['a prompt over a wrapped row', ...resized('shell', [2811, 3686, 4836])],
  },
  {
    why: 'Blood remembers the place of a prompt, Ghostty its row: after output in the row of a prompt, or a line inserted or deleted above it, a jump can land elsewhere.',
    names: [
      'output in the row of a prompt',
      'a line inserted above a prompt',
      ...resized('shell', [1336]),
    ],
  },
  {
    why: 'After a full reset (ESC c) Ghostty clears the prompt in a resize, for the shell to write it again; Blood leaves it.',
    names: both('a reset, a prompt, then a narrower window'),
  },
  {
    why: 'ED 22 on the other screen does nothing in Blood. Ghostty clears it.',
    names: ['the other screen scrolled away (ED 22)'],
  },
  {
    why: 'A packet of OSC 5522 that is too long ends the write with EFBIG in Blood. Ghostty drops it and ends with DONE.',
    names: ['OSC 5522: a piece over the limit', 'OSC 5522: metadata over the limit'],
  },
  {
    why: 'Blood takes the rest of an OSC 5522 whose metadata is malformed in one place. Ghostty drops what follows.',
    names: [
      'OSC 5522: metadata without an equals sign',
      'OSC 5522: metadata with spaces',
      'OSC 5522: a read with metadata without an equals sign',
    ],
  },
  {
    why: 'A prompt mark with an unknown end in the same line: Ghostty still sees a prompt.',
    names: ['hostile text: prompt marks'],
  },
  {
    why: 'The blank that is left at the edge when a wide character wraps has the link and the style of the text in Ghostty, none in Blood.',
    names: [
      'a link before a wide character that wraps',
      ...runs(
        'output',
        [
          40, 437, 975, 1626, 1825, 1827, 2037, 2092, 2137, 2443, 2468, 2728, 2959, 3353, 3564,
          3658, 3783, 3926, 4119, 4238, 4449, 5001, 5396, 5576, 5752,
        ],
      ),
    ],
  },
  {
    why: 'Half of a flag is one cell wide in Blood and two in Ghostty.',
    names: [
      'half of a flag',
      ...runs(
        'output',
        [
          64, 657, 711, 794, 836, 895, 1388, 1918, 2141, 2354, 2833, 3027, 3124, 3467, 3527, 4016,
          4046, 4764, 4882, 4892, 5069, 5415, 5504, 5692, 5750,
        ],
      ),
    ],
  },
  {
    why: 'With wrapping off, a wide or joined character at the edge lands elsewhere.',
    names: [...runs('output', [1949, 2898, 3750, 3972, 3975, 4937, 4957, 5819])],
  },
  {
    why: 'At the edge, before the wrap: a soft reset, a tab back and an erased scrollback cancel the wrap in one engine and not in the other.',
    names: [
      'a soft reset at the edge',
      'a tab back at the edge',
      ...runs('output', [213, 1000, 2069, 2420, 4909]),
    ],
  },
  {
    why: 'A soft reset closes an open link in Blood only.',
    names: ['a soft reset with an open link', ...runs('output', [2400])],
  },
  {
    why: 'DECALN turns the origin mode off in Ghostty, and a restored cursor is moved into new margins in Blood.',
    names: ['an alignment test in margins', ...runs('output', [202])],
  },
  {
    why: 'One REP repeats at most two screens in Blood.',
    names: ['a repeat of more than two screens'],
  },
  {
    why: 'Blood keeps 16 accents on a character, and reads other parameters than Ghostty when there are too many.',
    names: ['endless: a character with many accents', 'endless: parameters without an end'],
  },
];
