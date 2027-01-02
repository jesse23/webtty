import { describe, expect, test } from 'bun:test';
import { screenCells } from '../vendor/tests/support/engine-rows';
import { loadEngine } from '../vendor/tests/support/wasm';
import { SizedReplay } from './sized-replay';

/** A replay whose grid calls and writes go to `log`. */
function setup() {
  const log: string[] = [];
  const replay = new SizedReplay({
    resize: (cols, rows) => log.push(`resize ${cols}x${rows}`),
    restore: () => log.push('restore'),
    keepView: (writes) => writes(),
  });
  const receive = (data: string) => {
    const held = replay.holds(data);
    if (!held) replay.write(data, (text) => log.push(text));
    return held;
  };
  replay.connected();
  return { log, replay, receive };
}

const header = (...parts: [number, number, number][]) => JSON.stringify({ type: 'replay', parts });

describe('SizedReplay', () => {
  test('writes nothing until the replay is whole, then each part at its size', () => {
    const { log, receive } = setup();
    expect(receive(header([3, 80, 24], [4, 100, 30]))).toBe(true);
    expect(receive('ab')).toBe(true);
    expect(receive('cde')).toBe(true);
    expect(log).toEqual([]);
    expect(receive('fg')).toBe(false);
    expect(log).toEqual(['resize 80x24', 'abc', 'resize 100x30', 'defg', 'restore']);
    receive('live');
    expect(log.at(-1)).toBe('live');
  });

  test('behind ConPTY a part after a resize is written by follow, the first one is not', () => {
    const log: string[] = [];
    const replay = new SizedReplay({
      resize: (cols, rows) => log.push(`resize ${cols}x${rows}`),
      restore: () => log.push('restore'),
      keepView: (writes) => writes(),
      follow: (part, cols, rows, feed) => {
        log.push(`follow ${cols}x${rows}`);
        feed(part);
      },
    });
    replay.connected();
    replay.holds(header([2, 80, 24], [2, 100, 30]));
    replay.holds('abcd');
    replay.write('abcd', (text) => log.push(text));
    expect(log).toEqual(['resize 80x24', 'ab', 'follow 100x30', 'cd', 'restore']);
  });

  test('the parts are one write to the terminal, and restore is told the last size', () => {
    const log: string[] = [];
    const replay = new SizedReplay({
      resize: (cols, rows) => log.push(`resize ${cols}x${rows}`),
      restore: (cols, rows) => log.push(`restore from ${cols}x${rows}`),
      keepView: (writes) => {
        log.push('keep');
        writes();
        log.push('kept');
      },
    });
    replay.connected();
    replay.holds(header([1, 80, 24], [1, 100, 30]));
    replay.holds('ab');
    replay.write('ab', (text) => log.push(text));
    expect(log).toEqual([
      'keep',
      'resize 80x24',
      'a',
      'resize 100x30',
      'b',
      'restore from 100x30',
      'kept',
    ]);
  });

  test('live output in the last message is written after it, at the own size', () => {
    const { log, receive } = setup();
    receive(header([2, 80, 24]));
    receive('ablive');
    expect(log).toEqual(['resize 80x24', 'ab', 'restore', 'live']);
  });

  test('without a header, or after an empty replay, output is written as it comes', () => {
    const plain = setup();
    plain.receive('banner');
    plain.receive(header([5, 80, 24])); // a program printed it
    expect(plain.log).toEqual(['banner', header([5, 80, 24])]);
    const empty = setup();
    expect(empty.receive(header([0, 80, 24]))).toBe(true);
    empty.receive('live');
    expect(empty.log).toEqual(['live']);
  });

  test('a new connection drops a replay that did not finish', () => {
    const { log, replay, receive } = setup();
    receive(header([9, 80, 24]));
    receive('half');
    replay.connected();
    receive(header([2, 90, 30]));
    receive('ok');
    expect(log).toEqual(['resize 90x30', 'ok', 'restore']);
  });

  test('puts the size back when a write throws', () => {
    const { log, replay } = setup();
    replay.holds(header([1, 80, 24]));
    replay.holds('a');
    expect(() =>
      replay.write('a', () => {
        throw new Error('parse');
      }),
    ).toThrow('parse');
    expect(log).toEqual(['resize 80x24', 'restore']);
  });

  test('keeps the lines that ConPTY repaints after a resize would cover (ADR 077)', async () => {
    const lines = Array.from({ length: 40 }, (_, i) => `line ${i + 1}`);
    const before = lines.join('\r\n');
    // From 10 to 20 rows: ConPTY draws its 10 rows again at the top of the taller screen
    const repaint = `\x1b[H${lines.slice(-10).join('\x1b[K\r\n')}\x1b[J`;
    const engine = await loadEngine();
    const shown = (sized: boolean) => {
      const term = engine.createTerminal(30, 20, { resizePullScrollback: false });
      const replay = new SizedReplay({
        resize: (cols, rows) => term.resize(cols, rows),
        restore: () => term.resize(30, 20),
        keepView: (writes) => writes(),
      });
      replay.connected();
      if (sized) replay.holds(header([before.length, 40, 10], [repaint.length, 30, 20]));
      replay.holds(before + repaint);
      replay.write(before + repaint, (data) => term.write(data));
      const rows = [];
      for (let y = 0; y < term.getScrollbackLength(); y++) rows.push(term.rowAt(y)?.cells);
      for (let y = 0; y < 20; y++) rows.push(screenCells(term, y));
      const text = rows.map((row) =>
        (row ?? [])
          .map((c) => String.fromCodePoint(c.codepoint || 32))
          .join('')
          .trim(),
      );
      term.free();
      return text.filter(Boolean);
    };
    expect(shown(true)).toEqual(lines);
    expect(shown(false)).toEqual([...lines.slice(0, 20), ...lines.slice(-10)]);
  });
});
