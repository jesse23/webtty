import { describe, expect, test } from 'bun:test';
import { RisScan } from '../../ghostty-web/engine/ris-scan';

// The RIS scan (ADR 073): where each ESC c ends, across writes.

const bytes = (text: string) => new TextEncoder().encode(text);

describe('RisScan', () => {
  test.each([
    { name: 'no bytes', data: '', at: -1 },
    { name: 'plain text', data: 'abc', at: -1 },
    { name: 'another sequence', data: '\x1b[31mc', at: -1 },
    { name: 'a RIS', data: 'a\x1bcb', at: 3 },
    { name: 'the first of two', data: '\x1bc\x1bc', at: 2 },
    { name: 'after another ESC', data: '\x1b\x1bc', at: 3 },
    { name: 'inside a string', data: '\x1b]0;title\x1bc', at: 11 },
    { name: 'with control characters inside', data: '\x1b\r\n\0\x7fc', at: 6 },
    { name: 'cancelled by CAN', data: '\x1b\x18c', at: -1 },
    { name: 'an ESC at the end', data: 'abc\x1b', at: -1 },
  ])('$name', ({ data, at }) => {
    expect(new RisScan().next(bytes(data))).toBe(at);
  });

  test('goes on from an index', () => {
    const scan = new RisScan();
    const data = bytes('\x1bcab\x1bc');
    expect(scan.next(data, 2)).toBe(6);
    expect(scan.next(data, 6)).toBe(-1);
  });

  test('finds a RIS split around control characters', () => {
    const scan = new RisScan();
    scan.fed(bytes('x\x1b\r'));
    scan.fed(bytes('\n'));
    expect(scan.next(bytes('\0cx'))).toBe(2);
    scan.fed(bytes('\x18'));
    expect(scan.next(bytes('c'))).toBe(-1);
  });

  test('finds a RIS split across writes, an empty write between them included', () => {
    const scan = new RisScan();
    scan.fed(bytes('x\x1b'));
    scan.fed(bytes(''));
    expect(scan.next(bytes('cx'))).toBe(1);
    // Only its first byte can finish the split one
    expect(scan.next(bytes('cx'), 1)).toBe(-1);
    expect(scan.next(bytes('[c'))).toBe(-1);
    scan.fed(bytes('cx'));
    expect(scan.next(bytes('c'))).toBe(-1);
  });
});
