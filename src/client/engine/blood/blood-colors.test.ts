// Colours by name in OSC 4, 10, 11 and 12, which the wrapper turns into numbers (ADR 079).
import { describe, expect, test } from 'bun:test';
import fs from 'node:fs';
import path from 'node:path';
import { askBoth } from '../../test-support/engine-pair';
import type { EngineTerminal } from '../engine-types';

const SOURCE = path.resolve(import.meta.dir, '../../vendor/blood-vt/wrapper/colors.blood');
/** Every name that the wrapper knows, with its spaces, and the grays. */
const NAMES = [
  ...[...fs.readFileSync(SOURCE, 'utf8').matchAll(/\("([a-z0-9 ]+)", 0x/g)].map((m) => m[1]),
  ...Array.from({ length: 101 }, (_, i) => [`gray${i}`, `grey${i}`]).flat(),
];
const ASK = '\x1b]10;?\x07\x1b]11;?\x07\x1b]12;?\x07\x1b]4;7;?;8;?\x07';

/** What the colours are after each output, from the same start. */
const colorsAfter = (outputs: readonly string[]) => (term: EngineTerminal) =>
  outputs.map((output) => {
    term.write('\x1b]104\x07\x1b]10;#010101\x07\x1b]11;#020202\x07\x1b]12;#030303\x07');
    term.write(output);
    term.write(ASK);
    let all = '';
    while (term.hasResponse()) all += term.readResponse();
    return [output, all];
  });

describe('colours by name as in Ghostty', () => {
  test('every name, also in capitals and without its spaces', async () => {
    const forms = NAMES.flatMap((name) => [name, name.toUpperCase(), name.replaceAll(' ', '')]);
    const outputs = [...new Set(forms)].map((name) => `\x1b]11;${name}\x07`);
    const { blood, ghostty } = await askBoth(colorsAfter(outputs));
    expect(outputs.length).toBeGreaterThan(1000);
    expect(blood).toEqual(ghostty);
    const unset = blood.filter(([, answer]) => answer.includes('11;rgb:0202/0202/0202'));
    expect(unset).toEqual([]);
  });

  test.each([
    '\x1b]10;red\x1b\\',
    '\x1b]12; Light Blue\t\x07',
    '\x1b]10;red;green;blue\x07',
    '\x1b]11;red;#123456\x07',
    '\x1b]4;7;navy;8;web green\x07',
    '\x1b]4;7;rgb:1/2/3;8;tomato\x07',
    '\x1b]4;red;7\x07',
    '\x1b]4;7\x07',
    '\x1b]10;red\x18',
    '\x1b]13;red\x07',
  ])('%j', async (output) => {
    const { blood, ghostty } = await askBoth(colorsAfter([output]));
    expect(blood).toEqual(ghostty);
  });

  test.each([
    ['re d', 'darkolivegreen 3', 'light goldenrodyellow', 'dark  red', 'da'],
    ['gray101', 'gray 5', 'gray05', 'grey00', 'gray-1', 'groy5', 'red5', 'redd', 'zzz', 'a', ''],
  ])('no name: %j, %j and others', async (...names) => {
    const outputs = names.map((name) => `\x1b]11;${name}\x07`);
    const { blood, ghostty } = await askBoth(colorsAfter(outputs));
    expect(blood).toEqual(ghostty);
    for (const [, answer] of blood) expect(answer).toContain('11;rgb:0202/0202/0202');
  });

  test('a name that comes in parts', async () => {
    const { blood, ghostty } = await askBoth((term) => {
      for (const byte of '\x1b]11;dark orange\x1b\\\x1b]11;?\x07') term.write(byte);
      return term.readResponse();
    });
    expect(blood).toEqual(ghostty);
    expect(blood).toContain('rgb:ffff/8c8c/0000');
  });
});
