// Derived from coder/ghostty-web lib/terminal.ts (MIT, see LICENSE and PROVENANCE.md in terminal/).
// Wheel routing (controller): a wheel event goes to the embedder's handler, as scroll
// ticks to an app that tracks the mouse, or as arrow keys on the alternate screen, paced
// over frames (ADR 045, ADR 049). Moved out of terminal.ts (ADR 061).

import { keyMods } from '../../engine/key-types';
import { AT_ONCE, type Pace } from '../glide';
import { type Disposable, listen } from '../../lifecycle/disposable-store';
import { TickPacer, type WheelAccumulator, wheelArrowKey, wheelArrows, wheelTicks } from './wheel';
import type { MouseController } from './mouse-controller';
import type { TerminalContext } from '../terminal-context';

/** DEC private mode 1: application cursor keys, which the arrow keys follow. */
const APP_CURSOR_KEYS_MODE = 1;

/**
 * The container's capture wheel listener and where each event goes. The normal screen's
 * scrollback is scrolled by the custom handler (webtty's SmoothScroll, ADR 040, ADR 045);
 * upstream's easing here is removed.
 */
export class WheelController implements Disposable {
  private customHandler?: (event: WheelEvent) => boolean;
  private pace?: (event: WheelEvent) => Pace;
  private readonly tickTravel: WheelAccumulator = { accum: 0, dir: 0 };
  private readonly arrowTravel: WheelAccumulator = { accum: 0, dir: 0 };
  private readonly listener: Disposable;

  /**
   * Adds the wheel listener: capture, so it runs before the browser scrolls, and not
   * passive, so it can cancel a zoom. `mouse` encodes the ticks; `pacer` sends them and the
   * arrows over frames, by default to the app.
   */
  constructor(
    private readonly terminal: TerminalContext,
    private readonly mouse: Pick<MouseController, 'encode'>,
    private readonly pacer: Pick<TickPacer, 'push' | 'cancel' | 'answered'> = new TickPacer(
      (data) => terminal.send(data),
    ),
  ) {
    const options = { passive: false, capture: true };
    this.listener = listen(terminal.element, 'wheel', this.handle, options);
  }

  /** The embedder's handler, which takes an event by returning true. */
  setCustomHandler(handler?: (event: WheelEvent) => boolean): void {
    this.customHandler = handler;
  }

  /** How to pace the ticks of an event sent to the app; without it they go at once. */
  setPace(pace?: (event: WheelEvent) => Pace): void {
    this.pace = pace;
  }

  /** The app's output arrived: ticks held for its answer may go (ADR 069). */
  answered(): void {
    this.pacer.answered();
  }

  /** Removes the listener and drops the queued ticks. Calling it again does nothing. */
  dispose(): void {
    this.pacer.cancel();
    this.listener.dispose();
  }

  /** Routes one wheel event. */
  readonly handle = (e: WheelEvent): void => {
    // Cancel only pinch and ctrl+wheel, which would zoom the page. A cancelled wheel
    // event makes Chrome hold the gesture's next event until the page has handled it,
    // which put scrolling about a frame behind native; nothing else on the page scrolls,
    // and overscroll-behavior stops rubber-banding and swipe-back. (webtty, ADR 045)
    if (e.ctrlKey) e.preventDefault();
    e.stopPropagation();

    if (this.customHandler && this.customHandler(e)) return;

    const { engine } = this.terminal;
    // App tracks the mouse (e.g. vim `set mouse=a`): report scroll ticks as mouse
    // buttons 4/5 (SGR 64/65) at the cell under the pointer, on either screen.
    if (engine.hasMouseTracking()) {
      this.sendTicks(e);
      return;
    }
    // Alternate screen (vim, less, htop): arrow keys to the application, one per line of
    // travel, paced like the ticks (webtty, ADR 045)
    if (engine.isAlternateScreen()) this.sendArrows(e);
  };

  /**
   * One tick, a press of button 4 (up) or 5 (down) at the pointer's cell as Ghostty
   * encodes it, repeated by the pacer. Nothing in X10 mode 9. (webtty, ADR 049)
   */
  private sendTicks(e: WheelEvent): void {
    const { renderer, options } = this.terminal;
    const { height } = renderer.getMetrics();
    const pace = this.pace?.(e) ?? AT_ONCE;
    const ticks = wheelTicks(this.tickTravel, e, height, options.mouseScrollSpeed);
    if (ticks === 0) return;
    const tick = this.mouse.encode({
      action: 'press',
      button: ticks < 0 ? 'four' : 'five',
      mods: keyMods(e),
      clientX: e.clientX,
      clientY: e.clientY,
      anyButtonPressed: false,
    });
    if (tick) this.pacer.push(tick, Math.sign(ticks), Math.abs(ticks), pace);
  }

  /** Arrow keys for the travel, ESC O A/B under application cursor keys (DECCKM). */
  private sendArrows(e: WheelEvent): void {
    const { renderer, rows, engine } = this.terminal;
    const pace = this.pace?.(e) ?? AT_ONCE;
    const lines = wheelArrows(this.arrowTravel, e, renderer.getMetrics().height, rows);
    if (lines === 0) return;
    const dir = Math.sign(lines);
    const key = wheelArrowKey(dir, engine.getMode(APP_CURSOR_KEYS_MODE, false));
    this.pacer.push(key, dir, Math.abs(lines), pace);
  }
}
