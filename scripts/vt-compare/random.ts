// Random output and resizes, the same for a seed, and the shortest part of a run that still
// shows a difference (util, ADR 079).

import type { Step } from './differences';
import { seeded } from './inputs';

type Random = (n: number) => number;
type Make = (random: Random) => Step;

const pick = <T>(random: Random, from: readonly T[]): T => from[random(from.length)];
const num = (random: Random) => pick(random, ['', '1', '2', '5', '10', '80', '999']);

const TEXT: Make[] = [
  (r) => 'word '.repeat(1 + r(30)),
  (r) => 'x'.repeat(r(120)),
  (r) => pick(r, ['漢字 ', '한국어', 'é́', '👩‍👩‍👧', '🇫🇷', 'a\tb', 'tab\t']),
  (r) => '\r\n'.repeat(1 + r(8)),
  () => '\r\n$ cmd',
];

/** What programs at a prompt and on a full screen send. */
const ORDINARY: Make[] = [
  ...TEXT,
  (r) => `\x1b[${1 + r(20)};${1 + r(40)}H`,
  () => '\x1b[H\x1b[2J',
  () => '\x1b[K',
  () => '\x1b[J',
  () => '\x1b[44mbg\x1b[K\x1b[0m',
  () => '\x1b[?1049h',
  () => '\x1b[?1049l',
  () => '\x1b7',
  () => '\x1b8',
];

/** Every sequence that moves, erases, scrolls or styles, with odd numbers too. */
const ANYTHING: Make[] = [
  ...TEXT,
  (r) => '\r\n'.repeat(r(40)),
  (r) => '\b'.repeat(r(5)),
  (r) => `\x1b[${num(r)};${num(r)}H`,
  (r) => `\x1b[${pick(r, ['', '1', '2', '3'])}J`,
  (r) => `\x1b[${pick(r, ['', '1', '2'])}K`,
  (r) => `\x1b[${num(r)}${pick(r, ['L', 'M', '@', 'P', 'X', 'S', 'T', 'I', 'Z'])}`,
  (r) => `ab\x1b[${1 + r(99)}b`,
  (r) => `\x1b[${num(r)}${pick(r, ['A', 'B', 'C', 'D', 'E', 'F', 'G', 'd'])}`,
  (r) => `\x1b[${num(r)};${num(r)}r`,
  (r) => `\x1b[?${pick(r, ['47', '1047', '1049', '1049'])}${pick(r, ['h', 'l'])}`,
  (r) => `\x1b[${pick(r, ['0', '1', '2', '3', '4', '4:3', '5', '7', '8', '9', '22', '27', '31'])}m`,
  (r) => `\x1b[${pick(r, ['93', '48;5;99', '38;2;1;2;3', '48:2::9:8:7', '58;5;3', '39', '49'])}m`,
  (r) => pick(r, ['\x1b7', '\x1b8', '\x1bM', '\x1bD', '\x1bE', '\x1b[?6l\x1b#8']),
  (r) => `\x1b[?${pick(r, ['5', '6', '7', '69'])}${pick(r, ['h', 'l'])}`,
  (r) => `\x1b[4${pick(r, ['h', 'l'])}`,
  (r) => pick(r, ['\x1b(0', '\x1b(B', '\x1b)0', '\x0e', '\x0f', '\x1bc', '\x1b]8;;\x07\x1b[!p']),
  (r) => pick(r, ['\x1b]8;;http://a.b/c\x07', '\x1b]8;;\x07', '\x1b[1"q', '\x1b[0"q', '\x1b[?2J']),
  () => '\x1b]11;#123\x07',
];

const PROMPT = '\x1b]133;D;0\x07\x1b]133;A\x07~ $ \x1b]133;B\x07';
const OUTPUT = '\r\n\x1b]133;C\x07';

/** A shell with webtty's prompt marks (ADR 074), what is typed there, and what its commands do. */
const SHELL: Make[] = [
  (r) => `ls -l${OUTPUT}${'\x1b[34mfile\x1b[0m name\r\n'.repeat(1 + r(20))}${PROMPT}`,
  (r) => `echo${OUTPUT}${'word '.repeat(r(60))}\r\n${PROMPT}`,
  (r) => `git log${OUTPUT}\x1b[?1049h\x1b[H${'log\r\n'.repeat(r(20))}\x1b[?1049l${PROMPT}`,
  () => `clear${OUTPUT}\x1b[H\x1b7\x1b[2J\x1b[3J${PROMPT}`,
  () => `printf x${OUTPUT}x\r\n\x1b[7m%\x1b[0m      \r \r${PROMPT}`,
  () => `\r\n${PROMPT}`,
  // Ctrl+L, a list of completions below the line, and the line typed anew. The cursor is saved
  // at the top, as one saved below the text is a known difference (known.ts)
  () => `\x1b[H\x1b7\x1b[2J${PROMPT}`,
  () => '\x1b[J\r\na.txt  b.txt\x1b[A\r\x1b[4C',
  () => '\r\x1b[K~ $ ',
  (r) => 'typed '.repeat(1 + r(20)),
];

/** A kind of random run: what it writes, and how often and how far it resizes. */
export interface Profile {
  ops: readonly Make[];
  steps: number;
  /** One step in so many is a resize; 0 for none. */
  resizeEvery: number;
  cols: readonly [least: number, span: number];
  rows: readonly [least: number, span: number];
  /** Parts of the terminal that are not compared. */
  ignore?: readonly string[];
  /** `resizePullScrollback`; true if it is left out. */
  pull?: boolean;
}

/** Ordinary output, in windows that people use. */
const RESIZES: Profile = {
  ops: ORDINARY,
  steps: 12,
  resizeEvery: 5,
  cols: [10, 70],
  rows: [4, 20],
};
/** A shell session, in windows that people use. */
const SESSION: Profile = {
  ops: SHELL,
  steps: 12,
  resizeEvery: 5,
  cols: [20, 80],
  rows: [6, 30],
};

export const PROFILES = {
  /** Any sequence, at one size. */
  output: {
    ops: ANYTHING,
    steps: 30,
    resizeEvery: 0,
    cols: [40, 1],
    rows: [12, 1],
    // Which row goes on with the one before, at margins and after an erase, is too
    // different to list (ADR 079)
    ignore: ['wrapped'],
  },
  resizes: RESIZES,
  shell: SESSION,
  // The same runs with the other setting: what a taller window uncovers stays in the scrollback
  'resizes-unpulled': { ...RESIZES, pull: false },
  'shell-unpulled': { ...SESSION, pull: false },
} satisfies Record<string, Profile>;

/** The size every random run starts at. */
export const START = [40, 12] as const;

/** The steps of run `seed`. */
export function randomSteps(profile: Profile, seed: number): Step[] {
  const random = seeded(seed);
  const { ops, steps, resizeEvery, cols, rows } = profile;
  return Array.from({ length: steps }, () =>
    resizeEvery && random(resizeEvery) === 0
      ? ([cols[0] + random(cols[1]), rows[0] + random(rows[1])] as const)
      : pick(random, ops)(random),
  );
}

/** A sequence, a line end or a character: what a step is cut between. */
// biome-ignore lint/suspicious/noControlCharactersInRegex: matching terminal sequences
const PIECE = /\x1b\][^\x07]*\x07|\x1b\[[^@-~]*[@-~]|\x1b[()]?.|\r\n|./gsu;

/** `list` without every item that `fails` does not need, in ever smaller parts. */
function without<T>(list: readonly T[], fails: (list: readonly T[]) => boolean): readonly T[] {
  let short = list;
  for (let size = short.length; size >= 1; size >>= 1) {
    for (let at = short.length - size; at >= 0; at -= size) {
      const less = [...short.slice(0, at), ...short.slice(at + size)];
      if (less.length && fails(less)) short = less;
      at = Math.min(at, short.length);
    }
  }
  return short;
}

/** `steps` without the steps, and then the pieces of text, that `fails` does not need. */
export function shrink(steps: readonly Step[], fails: (steps: readonly Step[]) => boolean): Step[] {
  let short = [...without(steps, fails)];
  for (let i = 0; i < short.length; i++) {
    const step = short[i];
    if (typeof step !== 'string') continue;
    const at = (pieces: readonly string[]) =>
      short.map((other, j) => (j === i ? pieces.join('') : other));
    short = at(without(step.match(PIECE) ?? [], (pieces) => fails(at(pieces))));
  }
  return [...without(short, fails)];
}
