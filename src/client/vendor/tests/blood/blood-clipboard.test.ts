import { describe, expect, test } from 'bun:test';
import { KittyClipboard, parsePacket } from '../../blood/blood-clipboard';
import { askBoth } from '../support/engine-pair';
import { ID_ASKS, IDS, TEXT, WRITES } from '../support/hostile';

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

describe('the id of an OSC 5522 packet', () => {
  for (const clipboardWrite of [true, false]) {
    for (const [what, ask] of Object.entries(ID_ASKS)) {
      test.each(Object.entries(IDS))(
        `${what}, writes allowed: ${clipboardWrite}, %s`,
        async (_, id) => {
          const { blood, ghostty } = await askBoth(
            (term) => {
              term.write(ask(id));
              return term.readResponse();
            },
            { config: { clipboardWrite } },
          );
          expect(blood).toBe(ghostty);
          const [, echoed = ''] = (blood ?? '').replace('\x1b\\', '').split(':id=');
          expect(echoed).toMatch(/^[a-zA-Z0-9\-_+.]{0,512}$/);
        },
      );
    }
  }
});

describe('KittyClipboard', () => {
  const packet = (type: string, pairs = '', payload = '') =>
    parsePacket(`${type}\0${pairs}\0${payload}\0\x07\0`);

  test('a write over the limit ends with EFBIG', () => {
    const clipboard = new KittyClipboard();
    clipboard.take(packet('write'), true);
    // 8 pieces of 8 MB decoded, more than one sequence can carry, and then one byte
    const piece = packet('wdata', `mime=${TEXT}`, 'AAAA'.repeat((8 << 20) / 3));
    for (let i = 0; i < 8; i++) expect(clipboard.take(piece, true)).toEqual({});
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

describe('parsePacket', () => {
  test('splits the metadata at its first equals sign', () => {
    const { metadata } = parsePacket('wdata\0mime=YQ==:bad:id=1\0\0\x07\0');
    expect([...metadata]).toEqual([
      ['mime', 'YQ=='],
      ['id', '1'],
    ]);
  });

  test('takes no terminator but the two of the protocol', () => {
    expect(parsePacket('read\0\0\0\x07\0').terminator).toBe('\x07');
    expect(parsePacket('read\0\0\0$(x)\0').terminator).toBe('\x1b\\');
  });
});
