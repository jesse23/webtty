import { describe, expect, test } from 'bun:test';
import { KittyClipboard, parsePacket } from '../../../ghostty-web/engine/blood/blood-clipboard';
import { askBoth } from '../../support/engine-pair';

const osc = (metadata: string, payload?: string) =>
  `\x1b]5522;${metadata}${payload === undefined ? '' : `;${payload}`}\x1b\\`;
const b64 = (text: string) => Buffer.from(text).toString('base64');
const TEXT = b64('text/plain');
const data = (mime: string, text = '') => osc(`type=wdata:mime=${b64(mime)}`, b64(text));
const aliases = (target: string, names: string) =>
  osc(`type=walias:mime=${b64(target)}`, b64(names));
const many = (count: number, one: (i: number) => string) =>
  Array.from({ length: count }, (_, i) => one(i));
const write = (...packets: string[]) => [osc('type=write:id=w'), ...packets, osc('type=wdata')];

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
  'an unpadded end': write(osc(`type=wdata:mime=${TEXT}`, 'aGk')),
  'base64 cut inside a group': write(
    osc(`type=wdata:mime=${TEXT}`, 'aG'),
    osc(`type=wdata:mime=${TEXT}`, 'k='),
  ),
  'another type while a group is open': write(
    osc(`type=wdata:mime=${TEXT}`, 'aG'),
    data('text/html', 'x'),
  ),
  'a type that comes back starts again': write(
    data('text/plain', 'old'),
    data('text/html', 'x'),
    data('text/plain', 'new'),
  ),
  'an alias for text': write(data('a/b', 'x'), aliases('a/b', 'text/plain other')),
  'an alias for a type without data': write(data('a/b', 'x'), aliases('c/d', 'text/plain')),
  'an alias without a target': write(osc('type=walias', b64('text/plain'))),
  'an alias that is no base64': write(osc(`type=walias:mime=${TEXT}`, '!')),
  'a MIME name of 256 characters': write(data('m'.repeat(256), 'x'), data('text/plain', 'y')),
  'a MIME name of 257 characters': write(data('m'.repeat(257), 'x'), data('text/plain', 'y')),
  'a MIME name that is no base64': write(osc('type=wdata:mime=!!', b64('x'))),
  'a MIME name that is no UTF-8': write(osc('type=wdata:mime=/w==', b64('x'))),
  'text after 63 types': write(...many(63, (i) => data(`t/${i}`)), data('text/plain', 'x')),
  'text after 64 types': write(...many(64, (i) => data(`t/${i}`)), data('text/plain', 'x')),
  'text after 64 aliases': write(
    data('a/b', 'x'),
    aliases('a/b', many(64, (i) => `n/${i}`).join(' ')),
    aliases('a/b', 'text/plain'),
  ),
  'a name too long for a prompt': [
    osc(`type=write:name=${b64('n'.repeat(257))}`),
    osc('type=wdata'),
  ],
  'a long password': [osc(`type=write:pw=${b64('p'.repeat(200))}`), osc('type=wdata')],
  'a read whose payload is no base64': [osc('type=read', '!!')],
  'a read whose payload is no UTF-8': [osc('type=read', '/w==')],
  'a write in place of an open one': [
    osc('type=write:id=first'),
    data('text/plain', 'a'),
    ...write(data('text/plain', 'b')),
  ],
};

/** Ids as a hostile file may hold them: what comes back is typed at the prompt. */
const IDS = {
  'a command substitution': 'a$(touch$IFS$9x)b',
  'backticks, a pipe, a space and quotes': '`x`|y z\'"<>&*!',
  'every character that may stay': 'azAZ09-_+.',
  'nothing that may stay': '$()',
  'letters that are not ASCII': 'aéß世b',
  '512 characters': 'i'.repeat(512),
  '513 characters': 'i'.repeat(513),
  '600 characters, every other one bad': 'i$'.repeat(600),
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

describe('the id of an OSC 5522 packet', () => {
  const asks: Record<string, (id: string) => string> = {
    'a read': (id) => osc(`type=read:id=${id}`),
    'a write that ends well': (id) => osc(`type=write:id=${id}`) + osc('type=wdata'),
    'a write that ends badly': (id) =>
      osc(`type=write:id=${id}`) + osc(`type=wdata:mime=${TEXT}`, '!'),
  };
  for (const clipboardWrite of [true, false]) {
    for (const [what, ask] of Object.entries(asks)) {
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
