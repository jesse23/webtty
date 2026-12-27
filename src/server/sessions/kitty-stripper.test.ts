// Tests for KittyStripper: what is stored of a stream with graphics commands, whatever the
// chunks, and that a client shown the stored part prints what one that saw it live printed
// (against the client's own ApcSplitter, ADR 072).
import { describe, expect, test } from 'bun:test';
import { ApcSplitter, MAX_APC_BYTES } from '../../client/features/kitty/protocol/apc-splitter';
import { KittyStripper, MAX_COMMAND } from './kitty-stripper';

const ST = '\x1b\\';

/** What is stored of `chunks`, including the start of a sequence still held. */
function stored(chunks: string[], stripper = new KittyStripper()): string {
  const kept = chunks.map((chunk) => stripper.strip(chunk)).join('');
  return kept + stripper.joinSuffix;
}

/** The text the client hands to its terminal for `stream`. */
const printed = (...stream: string[]): string => {
  const splitter = new ApcSplitter();
  return stream
    .flatMap((data) => splitter.feed(data))
    .map((segment) => (segment.type === 'text' ? segment.text : ''))
    .join('');
};

describe('what is stored', () => {
  const cases: [name: string, output: string, kept: string][] = [
    ['plain text', 'one\r\ntwo', 'one\r\ntwo'],
    ['a graphics command goes', `a\x1b_Gi=1;AAAA${ST}b`, 'ab'],
    ['one with no payload goes', `a\x1b_Ga=d${ST}b`, 'ab'],
    ['several in a row go', `\x1b_Gm=1;AA${ST}\x1b_Gm=0;AA${ST}x`, 'x'],
    ['another APC stays', `a\x1b_note${ST}b`, `a\x1b_note${ST}b`],
    ['a DCS stays', `\x1bP1$r0m${ST}`, `\x1bP1$r0m${ST}`],
    ['an OSC stays', '\x1b]0;_G title\x07x', '\x1b]0;_G title\x07x'],
    ['other sequences stay', '\x1b[31mred\x1b7\x1bc', '\x1b[31mred\x1b7\x1bc'],
    ['an ESC before the command stays', `\x1b\x1b_Gi=1;AA${ST}x`, '\x1bx'],
    ['the 8-bit APC stays, as in the client', 'a\x9fGi=1;AA\x9cb', 'a\x9fGi=1;AA\x9cb'],
    ['an ESC ends a command and starts a sequence', '\x1b_Gi=1;AA\x1b[31mred', '\x1b[31mred'],
    ['an ESC can start the next command', `\x1b_Gi=1;AA\x1b_Gi=2;BB${ST}x`, 'x'],
    ['CAN cancels a command', 'a\x1b_Gi=1;AA\x18b', 'ab'],
    ['SUB cancels a command', 'a\x1b_Gi=1;AA\x1ab', 'ab'],
    ['ST after a CAN is text', `a\x1b_Gi=1;AA\x18${ST}b`, `a${ST}b`],
    ['line breaks in a payload are part of it', `\x1b_Gi=1;AA\r\nAA\r\n${ST}x`, 'x'],
  ];
  test.each(cases)('%s', (_name, output, kept) => {
    expect(stored([output])).toBe(kept);
    expect(printed(stored([output]))).toBe(printed(output));
  });

  test('is the same for every way to split the output in three', () => {
    for (const [name, output, kept] of cases) {
      for (let a = 0; a <= output.length; a++) {
        for (let b = a; b <= output.length; b++) {
          const chunks = [output.slice(0, a), output.slice(a, b), output.slice(b)];
          expect([name, a, b, stored(chunks)]).toEqual([name, a, b, kept]);
        }
      }
    }
  });

  test('is the cursor move alone for an image that moves the cursor', () => {
    const image = `\x1b_Ga=T,f=24,s=20,v=40;${'A'.repeat(3200)}${ST}`;
    expect(stored([`a${image}b`])).toBe(`a\x1b_Ga=T,q=2,f=24,s=1,v=1,w=20,h=40${ST}b`);
  });

  test('is nothing for a large payload in many chunks', () => {
    const chunk = 'QUJD'.repeat(16 * 1024);
    const stripper = new KittyStripper();
    expect(stripper.strip('\x1b_Ga=T,C=1,i=1;')).toBe('');
    for (let i = 0; i < 500; i++) expect(stripper.strip(chunk)).toBe('');
    expect(stripper.strip(`${ST}done`)).toBe('done');
  });
});

describe('a command that never ends', () => {
  test('is hidden up to the next escape sequence', () => {
    const chunks = ['\x1b_Gi=1;AA', 'more\r\n', '$ ', '\x1b[?2004h$ ls'];
    expect(stored(chunks)).toBe('\x1b[?2004h$ ls');
  });

  test('stops hiding output at the first control character once over the limit', () => {
    const stripper = new KittyStripper(10);
    expect(stripper.strip('\x1b_Gi=1;AAAA\r\nAAAA')).toBe('');
    expect(stripper.strip('AAAA\r\n$ ls')).toBe('\r\n$ ls');
    expect(stripper.joinSuffix).toBe('');
    expect(stripper.strip('\r\nfile')).toBe('\r\nfile');
  });

  test('over the limit but ended leaves no cursor move, as the client refuses it', () => {
    const stripper = new KittyStripper(10);
    expect(stripper.strip(`\x1b_Ga=T,f=24,s=1,v=1;AAAA${ST}x`)).toBe('x');
  });

  test('has the limit at which the client refuses a command', () => {
    expect(MAX_COMMAND).toBe(MAX_APC_BYTES);
  });
});

describe('joinSuffix', () => {
  test('is empty between sequences', () => {
    const stripper = new KittyStripper();
    expect(stripper.joinSuffix).toBe('');
    stripper.strip(`a\x1b_Gi=1;AA${ST}b`);
    expect(stripper.joinSuffix).toBe('');
  });

  test('is what the output held back, or an APC the client drops', () => {
    const stripper = new KittyStripper();
    const after = (chunk: string) => {
      stripper.strip(chunk);
      return stripper.joinSuffix;
    };
    expect(after('a\x1b')).toBe('\x1b');
    expect(after('_')).toBe('\x1b_');
    expect(after('G')).toBe('\x1b_X');
    expect(after('i=1;AA\x1b')).toBe('\x1b_X\x1b');
    expect(after('\\')).toBe('');
  });
});

describe('a client that joins at any point', () => {
  // Deterministic, so a failure repeats.
  let seed = 72;
  const random = (n: number): number => {
    seed = (seed * 1103515245 + 12345) % 2 ** 31;
    return Math.floor((seed / 2 ** 31) * n);
  };
  const PIECES = [
    'text ',
    'é\u{1f600}\r\n',
    '\x1b[31m',
    '\x1b]0;t\x07',
    '\x1b',
    '\x18',
    ST,
    `\x1b_note${ST}`,
    '\x1b_Gi=1,a=T;AAAA',
    '\x1b_Gm=1;QUJD',
    `\x1b_Ga=T,f=24,s=9,v=9;AAAA${ST}`,
    `\x1b_Ga=p,i=1${ST}`,
  ];

  test('prints what a client that was there all along printed', () => {
    for (let round = 0; round < 300; round++) {
      const pieces = Array.from({ length: 8 }, () => PIECES[random(PIECES.length)]);
      // The splitter keeps an ESC at the very end back, so the output ends in another character.
      const output = `${pieces.join('')}.`;
      const whole = printed(output);
      for (let at = 0; at <= output.length; at++) {
        // The output before the join arrives in two chunks, cut anywhere.
        const cut = random(at + 1);
        const replay = stored([output.slice(0, cut), output.slice(cut, at)]);
        expect([output, at, printed(replay, output.slice(at))]).toEqual([output, at, whole]);
        expect(replay).not.toContain('QUJD');
      }
    }
  });
});
