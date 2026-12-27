// Tests for ReplaySizes: which characters of the scrollback were written at which size, also
// after a trim, and that the client reads the header the server writes (ADR 077).
import { describe, expect, test } from 'bun:test';
import { SizedReplay } from '../../client/connection/sized-replay';
import { MAX_PARTS, ReplaySizes, replayHeader } from './replay-sizes';

/** The parts of a scrollback of `length` characters. */
const partsOf = (sizes: ReplaySizes, length: number) =>
  sizes.map('x'.repeat(length), (part) => part).parts;

describe('ReplaySizes', () => {
  test('each part has the size the PTY had while it was written', () => {
    const sizes = new ReplaySizes();
    sizes.resized(80, 24);
    sizes.stored(3, 3);
    sizes.stored(2, 5);
    sizes.resized(100, 30);
    sizes.stored(4, 9);
    expect(partsOf(sizes, 9)).toEqual([
      [5, 80, 24],
      [4, 100, 30],
    ]);
  });

  test('the same size again, or one nothing was written at, adds no part', () => {
    const sizes = new ReplaySizes();
    sizes.resized(80, 24);
    sizes.stored(3, 3);
    sizes.resized(80, 24);
    sizes.resized(100, 30);
    sizes.resized(80, 24);
    sizes.stored(1, 4);
    expect(partsOf(sizes, 4)).toEqual([[4, 80, 24]]);
  });

  test('a trim shortens the oldest part and drops the ones that are gone', () => {
    const sizes = new ReplaySizes();
    sizes.resized(80, 24);
    sizes.stored(3, 3);
    sizes.resized(100, 30);
    sizes.stored(4, 6);
    expect(partsOf(sizes, 6)).toEqual([
      [2, 80, 24],
      [4, 100, 30],
    ]);
    sizes.stored(1, 4);
    expect(partsOf(sizes, 4)).toEqual([[4, 100, 30]]);
    sizes.stored(0, 0);
    expect(partsOf(sizes, 0)).toEqual([[0, 100, 30]]);
  });

  test('an edit gets each part with its offset, and the parts have the lengths it leaves', () => {
    const sizes = new ReplaySizes();
    sizes.resized(80, 24);
    sizes.stored(3, 3);
    sizes.resized(100, 30);
    sizes.stored(3, 6);
    const seen: [string, number][] = [];
    const replay = sizes.map('abcdef', (part, at) => {
      seen.push([part, at]);
      return part.replace(/[bc]/g, '');
    });
    expect(seen).toEqual([
      ['abc', 0],
      ['def', 3],
    ]);
    expect(replay).toEqual({
      text: 'adef',
      parts: [
        [1, 80, 24],
        [3, 100, 30],
      ],
    });
  });

  test('over the limit the oldest text goes to the next size, and none is lost', () => {
    const sizes = new ReplaySizes();
    for (let i = 1; i <= MAX_PARTS + 5; i++) {
      sizes.resized(i, 24);
      sizes.stored(1, i);
    }
    const parts = partsOf(sizes, MAX_PARTS + 5);
    expect(parts).toHaveLength(MAX_PARTS);
    expect(parts[0]).toEqual([6, 6, 24]);
    expect(parts.reduce((sum, [chars]) => sum + chars, 0)).toBe(MAX_PARTS + 5);
  });
});

test('the client reads the header', () => {
  const log: string[] = [];
  const replay = new SizedReplay({
    resize: (cols, rows) => log.push(`${cols}x${rows}`),
    restore: () => log.push('restore'),
    keepView: (writes) => writes(),
  });
  replay.connected();
  expect(
    replay.holds(
      replayHeader([
        [2, 80, 24],
        [1, 100, 30],
      ]),
    ),
  ).toBe(true);
  expect(replay.holds('abc')).toBe(false);
  replay.write('abc', (data) => log.push(data));
  expect(log).toEqual(['80x24', 'ab', '100x30', 'c', 'restore']);
});
