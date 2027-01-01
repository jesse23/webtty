// Random terminal output and resizes, the same for a seed (test support, ADR 064): what
// programs send at a prompt and on a full screen, and every kind of sequence that moves,
// erases, scrolls or styles.

type Random = (n: number) => number;

/** Output, or a new size. */
export type RandomStep = string | readonly [cols: number, rows: number];

/** Whole numbers below `n`, the same row of them for a seed (mulberry32). */
function seeded(seed: number): Random {
  let state = seed;
  return (n) => {
    state = (state + 0x6d2b79f5) | 0;
    let t = Math.imul(state ^ (state >>> 15), 1 | state);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) % n;
  };
}

const pick = <T>(random: Random, from: readonly T[]): T => from[random(from.length)] as T;
const num = (random: Random) => pick(random, ['', '1', '2', '5', '10', '80', '999']);

const OUTPUT: ((random: Random) => string)[] = [
  (r) => 'word '.repeat(1 + r(30)),
  (r) => 'x'.repeat(r(120)),
  (r) => pick(r, ['漢字 ', '한국어', 'e\u0301\u0301', '👩‍👩‍👧', '🇫🇷', 'a\tb', 'tab\t']),
  (r) => '\r\n'.repeat(1 + r(20)),
  () => '\r\n$ cmd',
  (r) => `\x1b[${num(r)};${num(r)}H`,
  (r) => `\x1b[${pick(r, ['', '1', '2', '3'])}J`,
  (r) => `\x1b[${pick(r, ['', '1', '2'])}K`,
  (r) => `\x1b[${num(r)}${pick(r, ['L', 'M', '@', 'P', 'X', 'S', 'T', 'A', 'B', 'C', 'D', 'G'])}`,
  (r) => `\x1b[${num(r)};${num(r)}r`,
  (r) => `\x1b[?1049${pick(r, ['h', 'l'])}`,
  (r) => `\x1b[${pick(r, ['0', '1', '4:3', '7', '93', '48;5;99', '38;2;1;2;3', '44'])}m`,
  (r) => pick(r, ['\x1b7', '\x1b8', '\x1bM', '\x1bD', '\x1b[?6l\x1b#8', '\x1bc']),
  (r) => `\x1b[?${pick(r, ['6', '7', '69'])}${pick(r, ['h', 'l'])}`,
  (r) => pick(r, ['\x1b]8;;http://a.b/c\x07', '\x1b]8;;\x07', '\x1b]11;#123\x07']),
];

/** The 30 steps of run `seed`; one in six is a resize. */
export function randomSteps(seed: number): RandomStep[] {
  const random = seeded(seed);
  return Array.from({ length: 30 }, () =>
    random(6) === 0 ? ([10 + random(70), 4 + random(20)] as const) : pick(random, OUTPUT)(random),
  );
}
