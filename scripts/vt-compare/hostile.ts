// What a hostile file may send, as scenarios: everything the terminal says and holds after it
// is compared (util, ADR 079).

import {
  EVIL,
  ID_ASKS,
  IDS,
  QUESTIONS,
  TEXT,
  WRITES,
} from '../../src/client/vendor/tests/support/hostile';
import type { Case } from './differences';

const big = (length: number) => 'A'.repeat(length);

/** Sequences that do not end, or end far too late, each with what comes after it. */
const ENDLESS: Record<string, string[]> = {
  'an OSC without an end': [`\x1b]2;${big(300_000)}`, big(300_000), '\x07after'],
  'an unknown OSC without an end': [`\x1b]4242;${big(300_000)}`, '\x1b\\after'],
  'an OSC number without an end': [`\x1b]${'1'.repeat(300_000)}`, ';x\x07after'],
  'an OSC broken off by CAN': [`\x1b]52;c;${big(300_000)}\x18after`],
  'a DCS without an end': [`\x1bP$q${big(300_000)}`, '\x1b\\after'],
  'an APC without an end': [`\x1b_x${big(300_000)}`, '\x1b\\after'],
  'parameters without an end': [`\x1b[${'1;'.repeat(100_000)}mafter`],
  'a parameter of many digits': [`\x1b[${'9'.repeat(100_000)}Bafter`],
  'a character with many accents': [`a${'\u0301'.repeat(10_000)}b`],
  'ESC without an end': ['\x1b'.repeat(100_000), 'cafter'],
  'bells without an end': ['\x07'.repeat(100_000), 'after'],
  'questions without an end': ['\x1b[6n'.repeat(5000), 'after'],
};

/** OSC 52 around its limits: Ghostty takes 8 MiB in all. */
const CLIPBOARD: Record<string, string[]> = {
  'a clipboard write of 5 MB': [`\x1b]52;c;${big(5_000_000)}\x07after`],
  'the same in pieces': [`\x1b]52;c;${big(2_500_001)}`, big(2_499_999), '\x07after'],
  'a clipboard write over the limit': [`\x1b]52;c;${big(8_500_000)}\x07after`],
  'a clipboard write that is no base64': [`\x1b]52;c;${big(40_000)}$${big(3)}\x07after`],
};

const packet = (text: string) => `\x1b]5522;${text}\x1b\\`;
const MIME = `mime=${TEXT}`;
const kittyWrite = (...packets: string[]) => [
  packet('type=write:id=w'),
  ...packets.map(packet),
  packet('type=wdata'),
];
/** OSC 5522 that the engines take in different ways, which the tests of WRITES leave out. */
const KITTY: Record<string, string[]> = {
  'a piece over the limit': kittyWrite(`type=wdata:${MIME};${big(9_000_000)}`),
  'metadata over the limit': kittyWrite(`type=wdata:x=${big(20_000)}:${MIME};QUJD`),
  'metadata without an equals sign': kittyWrite(`type=wdata:bad:${MIME};QUJD`),
  'metadata with spaces': kittyWrite(`type=wdata: mime =${TEXT};QUJD`),
  'a read with metadata without an equals sign': [packet('type=read:bad:id=1;Lg==')],
};

const scenarios = (kind: string, inputs: Record<string, string[]>): Case[] =>
  Object.entries(inputs).map(([name, input]) => ({ name: `${kind}: ${name}`, input }));

const questions = Object.entries(QUESTIONS).map(([name, bytes]) => [name, [bytes, EVIL]]);
const ids = Object.entries(ID_ASKS).flatMap(([what, ask]) =>
  Object.entries(IDS).map(([name, id]) => [`${what} with ${name}`, [ask(id)]]),
);

export const HOSTILE: Case[] = [
  ...scenarios('hostile text', Object.fromEntries(questions)),
  ...scenarios('OSC 5522', WRITES),
  ...scenarios('OSC 5522', KITTY),
  ...scenarios('OSC 5522 id', Object.fromEntries(ids)),
  ...scenarios('endless', ENDLESS),
  ...scenarios('clipboard', CLIPBOARD),
];
