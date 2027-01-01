import { describe, expect, test } from 'bun:test';
import {
  fromBase64,
  KittyClipboard,
  parsePacket,
} from '../../../ghostty-web/engine/blood/blood-clipboard';
import { askBoth } from '../../support/engine-pair';

const osc = (metadata: string, payload?: string) =>
  `\x1b]5522;${metadata}${payload === undefined ? '' : `;${payload}`}\x1b\\`;
const b64 = (text: string) => Buffer.from(text).toString('base64');
const TEXT = b64('text/plain');

const WRITES: Record<string, string[]> = {
  'a text': [osc('type=write'), osc(`type=wdata:mime=${TEXT}`, b64('hello')), osc('type=wdata')],
  'a text in two pieces, with an id': [
    osc('type=write:id=a1'),
    osc(`type=wdata:mime=${TEXT}`, b64('héllo ')),
    osc(`type=wdata:mime=${TEXT}`, b64('wörld')),
    osc('type=wdata'),
  ],
  'no text among the types': [
    osc('type=write'),
    osc(`type=wdata:mime=${b64('image/png')}`, b64('x')),
    osc('type=wdata'),
  ],
  'the primary selection': [
    osc('type=write:loc=primary'),
    osc(`type=wdata:mime=${TEXT}`, b64('p')),
    osc('type=wdata'),
  ],
  'data without a write': [osc(`type=wdata:mime=${TEXT}`, b64('x')), osc('type=wdata')],
  'a write of nothing': [osc('type=write'), osc('type=wdata')],
  'base64 that is none': [osc('type=write'), osc(`type=wdata:mime=${TEXT}`, '!!!')],
  'a read': [osc('type=read', b64('text/plain'))],
};

describe('OSC 5522 as Ghostty takes it', () => {
  for (const clipboardWrite of [true, false]) {
    test.each(Object.entries(WRITES))(`%s, writes allowed: ${clipboardWrite}`, async (_, all) => {
      const { blood, ghostty } = await askBoth(
        (term) => {
          return all.map((sequence) => {
            term.write(sequence);
            return { reply: term.readResponse(), effects: term.readEffects() };
          });
        },
        { config: { clipboardWrite } },
      );
      expect(blood).toEqual(ghostty);
    });
  }
});

describe('KittyClipboard', () => {
  const packet = (type: string, pairs = '', payload = '') =>
    parsePacket(`${type}\0${pairs}\0${payload}\0\x07\0`);

  test('a write over the limit ends with EFBIG', () => {
    const clipboard = new KittyClipboard();
    clipboard.take(packet('write'), true);
    const piece = packet('wdata', `mime=${TEXT}`, 'AAAA'.repeat(1 << 20));
    expect(clipboard.take(piece, true)).toEqual({});
    expect(clipboard.take(piece, true)).toEqual({});
    expect(clipboard.take(piece, true).reply).toBe('\x1b]5522;type=write:status=EFBIG\x07');
    expect(clipboard.take(packet('wdata'), true)).toEqual({});
  });

  test('a character cut between two pieces stays whole', () => {
    const clipboard = new KittyClipboard();
    const bytes = Buffer.from('世');
    clipboard.take(packet('write'), true);
    for (const part of [bytes.subarray(0, 1), bytes.subarray(1)]) {
      clipboard.take(packet('wdata', `mime=${TEXT}`, part.toString('base64')), true);
    }
    expect(clipboard.take(packet('wdata'), true).text).toBe('世');
  });
});

describe('helpers', () => {
  test('parsePacket splits the metadata at its first equals sign', () => {
    const { metadata } = parsePacket('wdata\0mime=YQ==:bad:id=1\0\0\x07\0');
    expect([...metadata]).toEqual([
      ['mime', 'YQ=='],
      ['id', '1'],
    ]);
  });

  test('fromBase64 takes base64 with or without padding, and nothing else', () => {
    expect(fromBase64('aGk=')).toEqual(Uint8Array.of(104, 105));
    expect(fromBase64('aGk')).toEqual(Uint8Array.of(104, 105));
    expect(fromBase64('!')).toBeNull();
  });
});
