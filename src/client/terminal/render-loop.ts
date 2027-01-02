// Derived from coder/ghostty-web lib/terminal.ts (MIT, see LICENSE and PROVENANCE.md in terminal/).
// The render loop (controller): one animation frame after another, each running
// beforeRender, a find step, the render, the replies that arose outside a write and the
// textarea anchoring, in that order (ADR 042, ADR 045, ADR 055, ADR 061, ADR 067).
// dispose() ends it, also from inside a frame (ADR 065).

import { browserClock, type Clock } from '../lifecycle/clock';
import type { Disposable } from '../lifecycle/disposable-store';
import type { FindController } from './find-controller';
import type { SyncHold } from './sync-hold';
import type { TerminalContext } from './terminal-context';
import type { WritePipeline } from './write-pipeline';

/** The steps of a frame; the loop has their order. */
export interface FrameSteps {
  /** The embedder's callback (attachBeforeRender), so an animation shows in this frame. */
  beforeRender(now: number): void;
  readonly finder: Pick<FindController, 'step'>;
  readonly sync: Pick<SyncHold, 'expire' | 'held' | 'frameHeld'>;
  /** Renders what changed. */
  paint(): void;
  readonly writes: Pick<WritePipeline, 'drainReplies'>;
  /** Keeps the input textarea on the cursor cell. */
  anchorTextarea(): void;
}

/**
 * Runs a frame at once on start() and then one per animation frame until cancelled. A frame
 * allocates nothing: the frame callback is made once.
 */
export class RenderLoop implements Disposable {
  private frameId?: number;
  private disposed = false;

  /** The clock's time stands in for the frame time of the first, synchronous frame. */
  constructor(
    private readonly terminal: Pick<TerminalContext, 'engine'>,
    private readonly steps: FrameSteps,
    private readonly clock: Clock = browserClock,
  ) {}

  /** Runs a frame now and keeps the loop going; does nothing while it already runs, or once disposed. */
  start(): void {
    if (this.frameId || this.disposed) return;
    this.frame();
  }

  /**
   * Stops the loop. Terminal.resize() stops it while the engine reallocates its buffers
   * and starts it again after, rather than skipping frames on a flag cleared by an
   * animation frame, which background tabs throttle.
   */
  cancel(): void {
    if (this.frameId) {
      this.clock.cancelAnimationFrame(this.frameId);
      this.frameId = undefined;
    }
  }

  /**
   * Stops the loop for good. A frame that is running ends after the step it is in, as the
   * engine is freed by then.
   */
  dispose(): void {
    this.disposed = true;
    this.cancel();
  }

  // Hot path: every frame. The order is fixed (ADR 061). The steps that call the embedder
  // may have disposed the terminal, so the loop looks after each of them.
  private readonly frame = (now = this.clock.now()): void => {
    const { steps } = this;
    steps.beforeRender(now);
    if (this.disposed) return;
    steps.finder.step(now);
    if (this.disposed) return;
    // Render with the engine's dirty tracking: it updates the render state once,
    // redraws only dirty rows and clears the dirty flags at the end. Not while the app
    // sends a synchronized update: the screen would show it half drawn (webtty, ADR 067)
    steps.sync.expire(now);
    if (steps.sync.held(now)) steps.sync.frameHeld();
    else steps.paint();
    // Replies that arose outside write() reach the PTY within a frame (webtty, ADR 042)
    if (this.terminal.engine.hasResponse()) steps.writes.drainReplies();
    if (this.disposed) return;
    // Keep the input textarea on the cursor cell (webtty)
    steps.anchorTextarea();
    this.frameId = this.clock.requestAnimationFrame(this.frame);
  };
}
