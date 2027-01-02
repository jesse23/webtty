// Derived from coder/ghostty-web lib/terminal.ts (MIT, see LICENSE and PROVENANCE.md in terminal/).
// The render loop (controller): one animation frame after another, each running beforeRender, a find step, the render, the replies that arose outside
// a write and the textarea anchoring, in that order (ADR 042, ADR 045, ADR 055, ADR 061,
// ADR 067).

import { browserClock, type Clock } from './clock';
import type { RenderLoopHost } from './host-types';

/**
 * Runs a frame at once on start() and then one per animation frame until cancelled. A frame allocates nothing: the frame callback is made once.
 */
export class RenderLoop {
  private frameId?: number;

  /** The clock's time stands in for the frame time of the first, synchronous frame. */
  constructor(
    private readonly host: RenderLoopHost,
    private readonly clock: Clock = browserClock,
  ) {}

  /** Runs a frame now and keeps the loop going; does nothing while it already runs. */
  start(): void {
    if (this.frameId) return;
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

  // Hot path: every frame. The order is fixed (ADR 061).
  private readonly frame = (now = this.clock.now()): void => {
    const host = this.host;
    host.beforeRender(now);
    host.stepFind(now);
    // Render with the engine's dirty tracking: it updates the render state once,
    // redraws only dirty rows and clears the dirty flags at the end. Not while the app
    // sends a synchronized update: the screen would show it half drawn (webtty, ADR 067)
    if (!host.renderHeld(now)) host.render();
    // Replies that arose outside write() reach the PTY within a frame (webtty, ADR 042)
    if (host.hasReplies()) host.drainReplies();
    // Keep the input textarea on the cursor cell (webtty)
    host.anchorTextarea();
    this.frameId = this.clock.requestAnimationFrame(this.frame);
  };
}
