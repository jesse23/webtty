import { describe, expect, test } from 'bun:test';
import { loadEngine, TEST_ENGINE } from '../../client/vendor/tests/support/wasm';
import { dropQueries, QueryFilter } from './query-filter';

const ST = '\x1b\\';

/** Queries the tab's engine answers. */
const ANSWERED = [
  '\x1bZ',
  '\x1b[c',
  '\x1b[0c',
  '\x1b[>c',
  '\x1b[>0c',
  '\x1b[=c',
  '\x1b[>q',
  '\x1b[>0q',
  '\x1b[5n',
  '\x1b[6n',
  '\x1b[?2026$p',
  '\x1b[4$p',
  '\x1b[14t',
  '\x1b[16t',
  '\x1b[18t',
  `\x1bP$qm${ST}`,
  `\x1b]10;?${ST}`,
  '\x1b]11;?\x07',
  `\x1b]10;?;?${ST}`,
  `\x1b]4;1;?${ST}`,
  `\x1b]4;1;?;2;?${ST}`,
  `\x1b]21;foreground=?${ST}`,
  `\x1b]5522;type=read;${ST}`,
  '\x1b[?15n',
];

/** Of these, what Blood leaves without an answer (ADR 079). */
const SILENT_ON_BLOOD = ['\x1bZ', '\x1b[=c', '\x1b[?6n', '\x1b[?15n'];

/** Sequences that look like a query but set or draw something. */
const KEPT = [
  '\x1bc',
  '\x1b[2 q',
  '\x1b[>4;2m',
  '\x1b[22;0t',
  '\x1b[8;24;80t',
  '\x1b[!p',
  '\x1b[>1u',
  '\x1b[?2004h',
  '\x1b[3J',
  '\x1b]11;#1f2021\x07',
  `\x1b]4;1;?;2;red${ST}`,
  '\x1b]0;what?\x07',
  `\x1b]133;A${ST}`,
  `\x1b]52;c;aGk=${ST}`,
];

describe('dropQueries', () => {
  test('drops every query the engine answers, and nothing around it', async () => {
    const ghostty = await loadEngine();
    for (const query of ANSWERED) {
      const term = ghostty.createTerminal(80, 24);
      term.setCellPixelSize(9, 18);
      term.write(query);
      const silent = TEST_ENGINE === 'blood' && SILENT_ON_BLOOD.includes(query);
      expect([query, term.readResponse() === null]).toEqual([query, silent]);
      term.free();
      expect([query, dropQueries(`a${query}b${query}`)]).toEqual([query, 'ab']);
    }
  });

  test.each(KEPT)('keeps %j', (sequence) => {
    expect(dropQueries(`a${sequence}b`)).toBe(`a${sequence}b`);
  });

  test('keeps a query cut off at either end', () => {
    expect(dropQueries('6n text \x1b[6')).toBe('6n text \x1b[6');
    expect(dropQueries('\x1b]11;?')).toBe('\x1b]11;?');
  });

  test('does not make a new sequence out of a lone ESC and the text after a query', () => {
    expect(dropQueries('\x1b\x1b[cc')).toBe('\x1b\x1b[cc');
  });

  test('is linear on output full of unfinished sequences', () => {
    const text = '\x1b]4;1;?'.repeat(40_000) + '\x1bP$q'.repeat(40_000);
    const start = performance.now();
    expect(dropQueries(text)).toBe(text);
    expect(performance.now() - start).toBeLessThan(500);
  });
});

describe('QueryFilter', () => {
  test.each(ANSWERED)('drops %j wherever the chunks split it', (query) => {
    for (let at = 1; at < query.length; at++) {
      const filter = new QueryFilter();
      const out = filter.push(`a${query.slice(0, at)}`) + filter.push(`${query.slice(at)}b`);
      expect([at, out, filter.release()]).toEqual([at, 'ab', '']);
    }
  });

  test.each(KEPT)('passes %j on whole wherever the chunks split it', (sequence) => {
    for (let at = 1; at < sequence.length; at++) {
      const filter = new QueryFilter();
      const out = filter.push(`a${sequence.slice(0, at)}`) + filter.push(`${sequence.slice(at)}b`);
      expect([at, out]).toEqual([at, `a${sequence}b`]);
    }
  });

  test('passes a query that never ends on once it is too long to be one', () => {
    const filter = new QueryFilter();
    const long = `\x1b]11;${'x'.repeat(5000)}`;
    expect(filter.push(long)).toBe(long);
    expect(filter.push('y')).toBe('y');
  });
});
