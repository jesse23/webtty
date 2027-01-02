import { describe, expect, test } from 'bun:test';
import { ClipboardWrite, isTextMime } from './blood-clipboard-write';

const b64 = (text: string) => Buffer.from(text).toString('base64');

/** What a write holds on to, in characters and bytes. */
function kept(write: ClipboardWrite): number {
  const { bytes, regions, aliases } = write as unknown as {
    bytes: Uint8Array;
    regions: Map<string, unknown>;
    aliases: Map<string, string>;
  };
  const names = [...regions.keys(), ...[...aliases].flat()];
  return bytes.length + names.join('').length;
}

describe('ClipboardWrite', () => {
  test('many names without data are not kept', () => {
    const write = new ClipboardWrite('', false);
    for (let i = 0; i < 20_000; i++) {
      const name = `${i}/`.padEnd(256, 'n');
      expect(write.add(name, '')).toBeNull();
      expect(write.alias(name, b64(`alias-${name.slice(0, 200)}`))).toBeNull();
    }
    expect(kept(write)).toBeLessThanOrEqual(64 * 256 + 64 * 2 * 256);
  });

  test('a type that comes back does not hide what it used', () => {
    const write = new ClipboardWrite('', false);
    const piece = 'AAAA'.repeat((8 << 20) / 4);
    const errors = Array.from({ length: 11 }, (_, i) => write.add(`t/${i % 2}`, piece));
    expect(errors.slice(0, 10)).toEqual(Array(10).fill(null));
    expect(errors[10]).toBe('EFBIG');
    expect(kept(write)).toBeLessThanOrEqual(64 * 1024 * 1024 + 6);
  });

  test('pieces may end inside a group', () => {
    const write = new ClipboardWrite('', false);
    for (const char of b64('hello')) expect(write.add('text/plain', char)).toBeNull();
    expect(write.end()).toEqual({ text: 'hello' });
  });

  test.each(['a=', 'aG=k', 'aGk=a', 'aG k'])('refuses %j', (payload) => {
    expect(new ClipboardWrite('', false).add('text/plain', payload)).toBe('EINVAL');
  });

  test('a write without data clears, one without text has none', () => {
    const write = new ClipboardWrite('', false);
    expect(write.end()).toEqual({ text: '' });
    write.add('image/png', '');
    expect(write.end()).toEqual({ text: null });
  });
});

// Ghostty's plain-text MIME names for clipboard writes (ADR 052).
describe('isTextMime', () => {
  test.each([
    ['text/plain', true],
    ['text/plain;charset=utf-8', true],
    ['UTF8_STRING', true],
    ['TEXT', true],
    ['STRING', true],
    ['text/html', false],
    ['image/png', false],
    ['Text/Plain', false],
    ['', false],
  ])('%p is %p', (mime, text) => {
    expect(isTextMime(mime)).toBe(text);
  });
});
