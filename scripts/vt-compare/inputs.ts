// The bytes the speed comparison feeds: made here, the same each time, or recorded in a
// folder of `*.vt` files (util, ADR 079).

import fs from 'node:fs';
import path from 'node:path';

/** A repeatable random number below `n` (mulberry32). */
export function seeded(seed: number): (n: number) => number {
  let state = seed;
  return (n) => {
    state = (state + 0x6d2b79f5) | 0;
    let t = Math.imul(state ^ (state >>> 15), 1 | state);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) % n;
  };
}

const WORDS = [
  'héllo',
  '世界',
  '한국어',
  '👩‍👩‍👧',
  '🇫🇷',
  'e\u0301tude',
  'Привет',
  '→│┌─┐',
  '👍🏽',
  'ok',
];

function lines(bytes: number, line: () => string): Uint8Array {
  const out: string[] = [];
  for (let size = 0; size < bytes; ) {
    const text = `${line()}\r\n`;
    size += Buffer.byteLength(text);
    out.push(text);
  }
  return new TextEncoder().encode(out.join(''));
}

/** Plain lines, dense colours and mixed Unicode, about `bytes` of each. */
export function madeInputs(bytes: number): Map<string, Uint8Array> {
  const random = seeded(1);
  const times = <T>(n: number, make: () => T) => Array.from({ length: n }, make);
  let count = 0;
  const colored = () => {
    const rgb = times(3, () => random(256)).join(';');
    const text = 'abcxyz'[random(6)].repeat(1 + random(7));
    return `\x1b[${[0, 1, 3, 4, 7, 9][random(6)]};38;2;${rgb};48;5;${random(256)}m${text}`;
  };
  return new Map([
    ['plain', lines(bytes, () => String(++count))],
    ['colours', lines(bytes, () => `${times(14, colored).join('')}\x1b[0m`)],
    ['unicode', lines(bytes, () => times(3 + random(37), () => WORDS[random(10)]).join(' '))],
  ]);
}

/** The recordings in `dir`, each cut at `bytes`. */
export function recordedInputs(dir: string, bytes: number): Map<string, Uint8Array> {
  const files = fs.readdirSync(dir).filter((file) => file.endsWith('.vt'));
  return new Map(
    files
      .sort()
      .map((file) => [
        path.basename(file, '.vt'),
        new Uint8Array(fs.readFileSync(path.join(dir, file)).subarray(0, bytes)),
      ]),
  );
}
