import { beforeAll, describe, expect, test } from 'bun:test';
import type { Ghostty, GhosttyTerminalConfig } from '../../ghostty-web/ghostty';
import { loadGhostty } from '../support/wasm';

// The default colours an app changes (ADR 073), read from the real wasm's render state:
// OSC 10/11/12 and their resets, reverse screen, RIS and the alternate screen.

let ghostty: Ghostty;
beforeAll(async () => {
  ghostty = await loadGhostty();
});

const CONFIG = { fgColor: 0xcccccc, bgColor: 0x1f2021, cursorColor: 0xffffff };
const NONE = { foreground: null, background: null, cursor: null };
const SET = '\x1b]10;#aabbcc\x07\x1b]11;#112233\x07\x1b]12;#010203\x07';
const ALL = { foreground: 0xaabbcc, background: 0x112233, cursor: 0x010203 };

/** The overrides after `writes`, on a terminal of `config`. */
function after(
  writes: readonly (string | Uint8Array)[],
  config: GhosttyTerminalConfig | undefined = CONFIG,
) {
  const term = ghostty.createTerminal(10, 3, config);
  for (const data of writes) term.write(data);
  const overrides = term.getColorOverrides();
  term.free();
  return overrides;
}

describe('getColorOverrides', () => {
  test.each([
    { name: 'nothing written', writes: [], expected: NONE },
    { name: 'ordinary output', writes: ['a\x1b[41mb\x1b[0m\x1b[?1049hc'], expected: NONE },
    { name: 'OSC 10, 11 and 12', writes: [SET], expected: ALL },
    { name: 'the configured colour itself', writes: ['\x1b]11;#1f2021\x07'], expected: NONE },
    { name: 'black', writes: ['\x1b]11;#000000\x07'], expected: { ...NONE, background: 0 } },
    {
      name: 'OSC 111 alone',
      writes: [SET, '\x1b]111\x07'],
      expected: { ...ALL, background: null },
    },
    { name: 'OSC 110-112', writes: [SET, '\x1b]110\x07\x1b]111\x07\x1b]112\x07'], expected: NONE },
    {
      name: 'reverse screen swaps the two',
      writes: ['\x1b[?5h'],
      expected: { foreground: 0x1f2021, background: 0xcccccc, cursor: null },
    },
    { name: 'reverse screen off', writes: ['\x1b[?5h', '\x1b[?5l'], expected: NONE },
    {
      name: 'reverse screen over OSC 11',
      writes: ['\x1b]11;#112233\x07\x1b[?5h'],
      expected: { foreground: 0x112233, background: 0xcccccc, cursor: null },
    },
    {
      name: 'set on the alternate screen: kept after it',
      writes: ['\x1b[?1049h\x1b]11;#112233\x07', '\x1b[?1049l'],
      expected: { ...NONE, background: 0x112233 },
    },
    { name: 'RIS', writes: [SET, '\x1b[?5h', '\x1bc'], expected: NONE },
    { name: 'RIS in the same write', writes: [`${SET}\x1bcafter`], expected: NONE },
    { name: 'RIS split across writes', writes: [SET, 'x\x1b', 'cy'], expected: NONE },
    { name: 'RIS as bytes', writes: [new TextEncoder().encode(`${SET}\x1bc`)], expected: NONE },
    { name: 'set again after a RIS in one write', writes: [`${SET}\x1bc${SET}`], expected: ALL },
    { name: 'two RIS in one write', writes: [`${SET}\x1bc${SET}\x1bc`], expected: NONE },
  ])('$name', ({ writes, expected }) => {
    expect(after(writes)).toEqual(expected);
  });

  test('without configured colours, against the fallbacks and no cursor colour', () => {
    expect(after([], {})).toEqual(NONE);
    expect(after([], undefined)).toEqual(NONE);
    expect(after([SET], {})).toEqual(ALL);
    expect(after([SET, '\x1bc'], {})).toEqual(NONE);
  });

  test('a configured colour with an alpha, which parses to 32 bits, is not an override', () => {
    const alpha = { fgColor: 0xccccccff, bgColor: 0x1f202180, cursorColor: 0xffffff80 };
    expect(after(['x'], alpha)).toEqual(NONE);
  });

  test('a RIS keeps the text around it as the output says', () => {
    const term = ghostty.createTerminal(10, 3, CONFIG);
    term.write('gone\x1bckept');
    const text = term.getLine(0)?.map((c) => String.fromCodePoint(c.codepoint || 32));
    expect(text?.join('').trim()).toBe('kept');
    expect(term.readResponse()).toBeNull();
    term.free();
  });

  test('a RIS finished by an until-ground write resets the colours', () => {
    const term = ghostty.createTerminal(10, 3, CONFIG);
    term.write(`${SET}\x1b`);
    expect(term.writeUntilGround(new TextEncoder().encode('cab'))).toBe(1);
    expect(term.getColorOverrides()).toEqual(NONE);
    // An until-ground write that ends another sequence does not
    term.write(`${SET}\x1b[3`);
    expect(term.writeUntilGround(new TextEncoder().encode('1mc'))).toBe(2);
    expect(term.getColorOverrides()).toEqual(ALL);
    term.free();
  });

  test('is the same object until a colour changes', () => {
    const term = ghostty.createTerminal(10, 3, CONFIG);
    const first = term.getColorOverrides();
    term.write('text\x1b]4;1;#123456\x07');
    expect(term.getColorOverrides()).toBe(first);
    term.write('\x1b]12;#010203\x07');
    expect(term.getColorOverrides()).not.toBe(first);
    term.free();
  });

  test('colour queries are answered with the colours now set', () => {
    const term = ghostty.createTerminal(10, 3, CONFIG);
    term.write('\x1b]10;?\x07\x1b]11;?\x07');
    expect(term.readResponse()).toBe(
      '\x1b]10;rgb:cccc/cccc/cccc\x07\x1b]11;rgb:1f1f/2020/2121\x07',
    );
    term.write('\x1b]11;#112233\x07\x1b]11;?\x07');
    expect(term.readResponse()).toBe('\x1b]11;rgb:1111/2222/3333\x07');
    term.write('\x1bc\x1b]11;?\x07');
    expect(term.readResponse()).toBe('\x1b]11;rgb:1f1f/2020/2121\x07');
    term.free();
  });
});
