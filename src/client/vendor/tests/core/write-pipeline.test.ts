import { describe, expect, test } from 'bun:test';
import { ManualClock } from '../../../test-support/manual-clock';
import type { EngineTerminal, TerminalEffects } from '../../engine/engine-types';
import { WritePipeline, type WriteSteps } from '../../terminal/core/write-pipeline';
import { terminalContext } from '../support/fake-terminal-context';
import { loadEngine } from '../support/wasm';

// The write pipeline: one write's fixed order against a recording engine and host
// (ADR 061), the view kept on its text (ADR 066), the effects, the alternate screen's
// scroll to the bottom, the echo render, the write callback, the sync hold's output (ADR
// 067), the reply drain and clear screen at ground (ADR 054) on a real engine.

const NO_EFFECTS: TerminalEffects = {
  bell: false,
  title: null,
  clipboard: null,
  notifications: [],
};

interface Options {
  /** What the engine's readEffects returns once. */
  effects?: TerminalEffects;
  replies?: string[];
  viewportY?: number;
  anchored?: boolean;
  alternate?: boolean;
  /** The engine write throws, as on a wasm trap. */
  throws?: boolean;
  /** The app's synchronized update is still open after the write. */
  inUpdate?: boolean;
  /** Where SyncHold.paintPoint says to paint; -1 by default. */
  paintAt?: number;
  /** The paint at an update's end throws, as a failing listener would. */
  paintThrows?: boolean;
}

/** A pipeline on a recording engine and host: `calls` logs both, in order. */
function recorded(options: Options = {}) {
  const calls: string[] = [];
  const replies = [...(options.replies ?? [])];
  let effects = options.effects ?? NO_EFFECTS;
  const engine: Partial<EngineTerminal> = {
    write: (data) => {
      if (options.throws) throw new Error('parse');
      calls.push(`engine.write ${JSON.stringify(typeof data === 'string' ? data : [...data])}`);
    },
    writeUntilGround: () => null,
    isAlternateScreen: () => options.alternate ?? false,
    cursorAtPrompt: () => false,
    getCursor: () => ({
      x: 0,
      y: 0,
      viewportX: 0,
      viewportY: 0,
      visible: true,
      style: 'block',
      blinking: false,
    }),
    readResponse: () => {
      const reply = replies.shift() ?? null;
      if (reply !== null) calls.push(`reply ${reply}`);
      return reply;
    },
    readEffects: () => {
      calls.push('readEffects');
      const once = effects;
      effects = NO_EFFECTS;
      return once;
    },
  };
  const clock = new ManualClock();
  return { calls, clock, pipeline: pipelineOn(engine, calls, options, clock) };
}

/** A pipeline over `engine` whose other steps log every call into `calls`. */
function pipelineOn(
  engine: Partial<EngineTerminal>,
  calls: string[],
  options: Options = {},
  clock = new ManualClock(),
): WritePipeline {
  const scrolled = (options.viewportY ?? 0) > 0;
  const terminal = terminalContext({
    wasmTerm: engine,
    send: (data) => void calls.push(`send ${JSON.stringify(data)}`),
    scrollToBottom: () => void calls.push('scrollToBottom'),
  });
  const steps: WriteSteps = {
    viewport: {
      pin: () => {
        calls.push('pinView');
        return scrolled;
      },
      unpin: () => calls.push('unpinView'),
      track: () => {
        calls.push('trackView');
        return scrolled ? () => calls.push('untrackView') : null;
      },
    },
    finder: { anchored: options.anchored ?? false },
    sync: {
      wrote: (data) => calls.push(`wroteOutput ${JSON.stringify(data)}`),
      inUpdate: () => options.inUpdate ?? false,
      held: () => options.inUpdate ?? false,
      paintPoint: () => options.paintAt ?? -1,
    },
    wheel: { answered: () => calls.push('answered') },
    focus: { followMode: () => calls.push('followFocusMode') },
    links: { invalidateCache: () => calls.push('outputChanged') },
    effects: ({ title }) => {
      if (title !== null) calls.push(`effects of ${title}`);
    },
    paint: () => {
      calls.push('paint');
      if (options.paintThrows) throw new Error('paint');
    },
    updatePainted: () => calls.push('updatePainted'),
  };
  return new WritePipeline(terminal, steps, clock);
}

describe('WritePipeline order', () => {
  test('view pinned, write, sync timing, replies, focus edge, effects, link cache, callback, echo', () => {
    const { calls, clock, pipeline } = recorded({
      effects: {
        ...NO_EFFECTS,
        title: 'vim',
      },
      replies: ['\x1b[1;1R', '\x1b[0n'],
      viewportY: 5,
    });
    let called = 0;
    pipeline.awaitEcho();
    pipeline.write('x', () => called++);
    expect(calls).toEqual([
      'pinView',
      'engine.write "x"',
      'unpinView',
      'wroteOutput "x"',
      'answered',
      'reply \x1b[1;1R',
      'send "\\u001b[1;1R"',
      'reply \x1b[0n',
      'send "\\u001b[0n"',
      'followFocusMode',
      'readEffects',
      'effects of vim',
      'outputChanged',
      'paint',
    ]);
    // The callback waits for the next frame
    expect(called).toBe(0);
    clock.frame();
    expect(called).toBe(1);
  });

  test('without effects, at the bottom and with no input sent, only the fixed steps run', () => {
    const { calls, clock, pipeline } = recorded();
    pipeline.write('x');
    expect(calls).toEqual([
      'pinView',
      'engine.write "x"',
      'wroteOutput "x"',
      'answered',
      'followFocusMode',
      'readEffects',
      'outputChanged',
    ]);
    expect(clock.pending.frames).toBe(0);
  });

  test('the echo render runs once, for the first write after input', () => {
    const { calls, pipeline } = recorded();
    pipeline.awaitEcho();
    pipeline.write('a');
    pipeline.write('b');
    expect(calls.filter((c) => c === 'paint')).toHaveLength(1);
  });

  test.each([
    // [anchored on a find match, alternate screen, what the view does]
    [false, false, ['pinView', 'unpinView']],
    [true, false, []],
    [false, true, ['scrollToBottom']],
    [true, true, ['scrollToBottom']],
  ])('a scrolled view, anchored %p, alternate %p: %p', (anchored, alternate, moves) => {
    const { calls, pipeline } = recorded({ viewportY: 3, anchored, alternate });
    pipeline.write('x');
    expect(calls.filter((c) => /^(pinView|unpinView|scrollToBottom)$/.test(c))).toEqual(moves);
  });

  test('a write that throws still unpins the view', () => {
    const { calls, pipeline } = recorded({ viewportY: 3, throws: true });
    expect(() => pipeline.write('x')).toThrow('parse');
    expect(calls).toEqual(['pinView', 'unpinView']);
  });

  test('the sync hold sees all the output, the part a waiting clear came after too (ADR 067)', async () => {
    const term = (await loadEngine()).createTerminal(20, 5);
    const calls: string[] = [];
    const pipeline = pipelineOn(term, calls);
    pipeline.write('\x1b[3');
    pipeline.clearAtGround();
    pipeline.write('C\x1b[?2026h');
    expect(calls.filter((c) => c.startsWith('wroteOutput')).at(-1)).toBe(
      'wroteOutput "C\\u001b[?2026h"',
    );
    term.free();
  });

  test('an update a held frame waits for is painted at its end, before the rest is written (ADR 067)', () => {
    const writes = (c: string[]) => c.filter((x) => /^(engine\.write|paint|updatePainted)/.test(x));
    const { calls, pipeline } = recorded({ paintAt: 3 });
    pipeline.write('endnext');
    expect(writes(calls)).toEqual([
      'engine.write "end"',
      'paint',
      'updatePainted',
      'engine.write "next"',
    ]);
    const atEnd = recorded({ paintAt: 3 });
    atEnd.pipeline.write(new TextEncoder().encode('end'));
    expect(writes(atEnd.calls)).toEqual(['engine.write [101,110,100]', 'paint', 'updatePainted']);
    // A pinned write keeps Ghostty's viewport off the view, and a find match moves the view
    // back only in the find step: both paint on a frame
    for (const options of [{ viewportY: 2 }, { anchored: true }]) {
      const whole = recorded({ paintAt: 3, ...options });
      whole.pipeline.write('endnext');
      expect(writes(whole.calls)).toEqual(['engine.write "endnext"']);
    }
  });

  test('inside a synchronized update nothing paints and no scroll tick is answered (ADR 067, ADR 069)', () => {
    const { calls, pipeline } = recorded({ paintAt: 3, inUpdate: true });
    pipeline.awaitEcho();
    pipeline.write('endnext');
    expect(calls.filter((c) => /^(engine|paint|update|answered)/.test(c))).toEqual([
      'engine.write "end"',
      'engine.write "next"',
    ]);
  });

  test('a paint that throws still writes the rest of the output (ADR 067)', () => {
    const { calls, pipeline } = recorded({ paintAt: 3, paintThrows: true });
    expect(() => pipeline.write('endnext')).toThrow('paint');
    expect(calls.filter((c) => c.startsWith('engine.write'))).toEqual([
      'engine.write "end"',
      'engine.write "next"',
    ]);
  });

  test('a waiting clear goes in at ground across the two halves of a painted write', async () => {
    const term = (await loadEngine()).createTerminal(20, 5);
    const calls: string[] = [];
    const pipeline = pipelineOn(term, calls, { paintAt: 4 });
    pipeline.write('top\r\n\x1b[3');
    pipeline.clearAtGround();
    pipeline.write('Cxx\x1b[?2026hbelow');
    expect(calls).toContain('updatePainted');
    expect(term.getScrollbackLength()).toBe(0);
    term.free();
  });

  test('drainReplies sends every queued reply', () => {
    const { calls, pipeline } = recorded({ replies: ['a', 'b'] });
    pipeline.drainReplies();
    expect(calls).toEqual(['reply a', 'send "a"', 'reply b', 'send "b"']);
  });
});

describe('WritePipeline dispose', () => {
  test('cancels the callbacks still waiting, and forgets the ones run; again does nothing (ADR 065)', () => {
    const { clock, pipeline } = recorded();
    const called: string[] = [];
    pipeline.write('a', () => called.push('a'));
    clock.frame();
    pipeline.write('b', () => called.push('b'));
    pipeline.write('c', () => called.push('c'));
    expect(clock.pending.frames).toBe(2);
    pipeline.dispose();
    pipeline.dispose();
    clock.frame();
    expect([called, clock.pending.frames]).toEqual([['a'], 0]);
  });
});

describe('WritePipeline clear at ground', () => {
  // Ghostty's clear_screen written to the terminal (ADR 054), on a real 20x5 engine.
  async function engine() {
    const loaded = await loadEngine();
    const term = loaded.createTerminal(20, 5);
    const calls: string[] = [];
    const pipeline = pipelineOn(term, calls);
    const sent = () => calls.filter((c) => c.startsWith('send'));
    return { term, pipeline, sent };
  }

  test('waits for a sequence cut off by a write, then clears where it ends', async () => {
    const { term, pipeline, sent } = await engine();
    for (let i = 0; i < 8; i++) pipeline.write(`line${i}\r\n`);
    pipeline.write('\x1b[3');
    pipeline.clearAtGround();
    expect(term.getScrollbackLength()).toBeGreaterThan(0);
    // The sequence ends (CUF 3): the clear goes in after it
    pipeline.write('Cafter');
    expect(term.getScrollbackLength()).toBe(0);
    expect(sent()).toEqual([]);
    term.free();
  });

  test('at an OSC 133 prompt, erases everything and sends FF', async () => {
    const { term, pipeline, sent } = await engine();
    pipeline.write('old\r\n\x1b]133;A\x07$ ');
    pipeline.clearAtGround();
    expect(sent()).toEqual(['send "\\f"']);
    term.free();
  });

  test('reset drops a waiting clear', async () => {
    const { term, pipeline } = await engine();
    for (let i = 0; i < 8; i++) pipeline.write(`line${i}\r\n`);
    pipeline.write('\x1b[3');
    pipeline.clearAtGround();
    pipeline.reset();
    pipeline.write('C');
    expect(term.getScrollbackLength()).toBeGreaterThan(0);
    term.free();
  });

  test('a waiting clear is dropped if the screen has turned alternate', async () => {
    const { term, pipeline } = await engine();
    for (let i = 0; i < 8; i++) pipeline.write(`line${i}\r\n`);
    const scrollback = term.getScrollbackLength();
    pipeline.write('\x1b[?1049');
    pipeline.clearAtGround();
    pipeline.write('h');
    expect(term.isAlternateScreen()).toBe(true);
    pipeline.write('\x1b[?1049l');
    expect(term.getScrollbackLength()).toBe(scrollback);
    term.free();
  });
});

describe('WritePipeline.keepView (ADR 077)', () => {
  test('pins the view once around all its writes, and paints in none of them', () => {
    const { calls, pipeline } = recorded({ viewportY: 5, paintAt: 1 });
    pipeline.keepView(() => {
      pipeline.write('ab');
      pipeline.write('cd');
    });
    const steps = calls.filter((c) => /pin|track|engine\.write|paint/i.test(c));
    expect(steps).toEqual(['trackView', 'engine.write "ab"', 'engine.write "cd"', 'untrackView']);
  });

  test('a write that throws leaves later writes to pin the view themselves', () => {
    const { calls, pipeline } = recorded({ viewportY: 5 });
    expect(() =>
      pipeline.keepView(() => {
        throw new Error('parse');
      }),
    ).toThrow('parse');
    pipeline.write('x');
    expect(calls.filter((c) => /pin|track/i.test(c))).toEqual([
      'trackView',
      'untrackView',
      'pinView',
      'unpinView',
    ]);
  });
});
