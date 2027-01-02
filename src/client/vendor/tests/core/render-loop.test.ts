import { describe, expect, test } from 'bun:test';
import { ManualClock } from '../../../test-support/manual-clock';
import { type FrameSteps, RenderLoop } from '../../terminal/core/render-loop';
import { terminalContext } from '../support/fake-terminal-context';

// The render loop on a manual clock: each frame's fixed order (ADR 061), the first frame
// run at once, stopping and restarting, and one frame callback reused for every frame.

/** A loop whose steps are logged; `replies` says whether replies are waiting. */
function loop(start = 100) {
  const clock = new ManualClock(start);
  const calls: string[] = [];
  /** When the sync hold was asked to end an update past its time. */
  const expired: number[] = [];
  const state = { replies: false, held: false };
  const terminal = terminalContext({ engine: { hasResponse: () => state.replies } });
  const steps: FrameSteps = {
    beforeRender: (now) => calls.push(`beforeRender ${now}`),
    finder: { step: (now) => calls.push(`stepFind ${now}`) },
    sync: {
      expire: (now) => expired.push(now),
      held: () => state.held,
      frameHeld: () => calls.push('frameHeld'),
    },
    paint: () => calls.push('render'),
    writes: { drainReplies: () => calls.push('drainReplies') },
    anchorTextarea: () => calls.push('anchorTextarea'),
  };
  const callbacks = new Set<unknown>();
  const counted = {
    ...clock,
    requestAnimationFrame: (callback: FrameRequestCallback) => {
      callbacks.add(callback);
      return clock.requestAnimationFrame(callback);
    },
  };
  const renderLoop = new RenderLoop(terminal, steps, counted);
  return { clock, calls, expired, state, callbacks, renderLoop };
}

describe('RenderLoop', () => {
  test('start runs a frame at once on the clock, in order, and queues the next', () => {
    const { calls, clock, renderLoop } = loop();
    renderLoop.start();
    expect(calls).toEqual(['beforeRender 100', 'stepFind 100', 'render', 'anchorTextarea']);
    expect(clock.pending.frames).toBe(1);
  });

  test('each frame passes its time, and drains replies before anchoring the textarea', () => {
    const { calls, clock, state, renderLoop } = loop(0);
    renderLoop.start();
    calls.length = 0;
    state.replies = true;
    clock.frame(16);
    expect(calls).toEqual([
      'beforeRender 16',
      'stepFind 16',
      'render',
      'drainReplies',
      'anchorTextarea',
    ]);
  });

  test("a frame inside the app's synchronized update skips only the render, and says so (ADR 067)", () => {
    const { calls, clock, expired, state, renderLoop } = loop(0);
    renderLoop.start();
    calls.length = 0;
    state.held = true;
    state.replies = true;
    clock.frame(16);
    expect(calls).toEqual([
      'beforeRender 16',
      'stepFind 16',
      'frameHeld',
      'drainReplies',
      'anchorTextarea',
    ]);
    expect(expired).toEqual([0, 16]);
    expect(clock.pending.frames).toBe(1);
  });

  test('start while running does nothing', () => {
    const { calls, clock, renderLoop } = loop();
    renderLoop.start();
    renderLoop.start();
    expect(calls.filter((c) => c === 'render')).toHaveLength(1);
    expect(clock.pending.frames).toBe(1);
  });

  test('cancel stops it, twice is a no-op, and start runs it again', () => {
    const { calls, clock, renderLoop } = loop();
    renderLoop.start();
    renderLoop.cancel();
    renderLoop.cancel();
    expect(clock.pending.frames).toBe(0);
    calls.length = 0;
    clock.frame();
    expect(calls).toEqual([]);
    renderLoop.start();
    expect(calls).toContain('render');
  });

  test('dispose stops it for good: start does nothing any more (ADR 065)', () => {
    const { calls, clock, renderLoop } = loop();
    renderLoop.start();
    renderLoop.dispose();
    expect(clock.pending.frames).toBe(0);
    calls.length = 0;
    renderLoop.start();
    expect(calls).toEqual([]);
    expect(clock.pending.frames).toBe(0);
  });

  test.each([
    ['the before-render callback', 'beforeRender 16', ['beforeRender 16']],
    ['a find step', 'stepFind 16', ['beforeRender 16', 'stepFind 16']],
    [
      'a reply on its way out',
      'drainReplies',
      ['beforeRender 16', 'stepFind 16', 'render', 'drainReplies'],
    ],
  ])('disposed by %s, the frame ends there and is the last (ADR 065)', (_what, at, ran) => {
    const { calls, clock, state, renderLoop } = loop(0);
    renderLoop.start();
    calls.length = 0;
    state.replies = true;
    const push = calls.push.bind(calls);
    calls.push = (call) => {
      if (call === at) renderLoop.dispose();
      return push(call);
    };
    clock.frame(16);
    expect(calls).toEqual(ran);
    expect(clock.pending.frames).toBe(0);
  });

  test('every frame requests the same callback: a frame allocates no closure', () => {
    const { clock, callbacks, renderLoop } = loop();
    renderLoop.start();
    for (let i = 0; i < 5; i++) clock.frame();
    expect(callbacks.size).toBe(1);
  });
});
