import { afterAll, describe, expect, test } from 'bun:test';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { screenText } from '../../src/client/vendor/tests/support/engine-rows';
import { enginePair } from './engines';
import { madeInputs, recordedInputs, seeded } from './inputs';
import { compare, feed, median, STREAM_BYTES } from './speed-run';

const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'vt-inputs-'));
afterAll(() => fs.rmSync(dir, { recursive: true, force: true }));

describe('inputs', () => {
  test('are the same each time, and about as long as asked', () => {
    const [a, b] = [madeInputs(2000), madeInputs(2000)];
    expect([...a.keys()]).toEqual(['plain', 'colours', 'unicode']);
    expect(a).toEqual(b);
    for (const bytes of a.values()) expect(bytes.length).toBeWithin(2000, 3000);
  });

  test('seeded numbers stay in range', () => {
    const random = seeded(7);
    for (let i = 0; i < 100; i++) expect(random(5)).toBeWithin(0, 5);
  });

  test('recordings are the .vt files of a folder, cut to a length', () => {
    fs.writeFileSync(path.join(dir, 'b.vt'), 'bbbb');
    fs.writeFileSync(path.join(dir, 'a.vt'), 'a');
    fs.writeFileSync(path.join(dir, 'notes.txt'), 'x');
    const found = recordedInputs(dir, 2);
    expect([...found].map(([name, bytes]) => [name, bytes.length])).toEqual([
      ['a', 1],
      ['b', 2],
    ]);
  });
});

describe('the speed run', () => {
  test('median takes the middle value', () => expect(median([9, 1, 5])).toBe(5));

  test('feed writes everything and leaves the screen clean', async () => {
    const [term] = (await enginePair())(20, 3);
    let time = 0;
    const ms = feed(term, new TextEncoder().encode('ab\r\ncd'), 3, () => time++);
    expect(ms).toBe(1);
    expect(screenText(term, 1, 1)).toBe('d');
    expect(term.update()).toBe(0);
  });

  test('compare gives a median for each contender, in the unit of the input', async () => {
    const make = await enginePair();
    const both = [0, 1].map((i) => ({ name: `${i}`, make: () => make(20, 3)[i] }));
    const small = compare(both, new Uint8Array(3000).fill(65), 1);
    expect(small.unit).toBe('µs per update');
    expect(small.medians.every((value) => value > 0)).toBe(true);
    expect(compare(both, new Uint8Array(STREAM_BYTES).fill(65), 1).unit).toBe('MB/s');
  });
});
