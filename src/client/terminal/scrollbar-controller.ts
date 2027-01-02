// Derived from coder/ghostty-web lib/terminal.ts (MIT, see LICENSE and PROVENANCE.md in terminal/).
// The terminal's scrollbar (controller): a press on the track jumps, a press on the thumb
// drags, and each scroll fades it in, then out after a pause; the hit test is the
// painter's geometry (render/scrollbar-geometry.ts). Moved out of terminal.ts (ADR 061);
// dispose() releases its listeners, auto-hide and fade (ADR 065).

import { browserClock, type Clock } from '../lifecycle/clock';
import { DisposableStore, type ListenerTarget, listen } from '../lifecycle/disposable-store';
import {
  inScrollbarColumn,
  SCROLLBAR_PADDING,
  scrollbarThumbHeight,
  scrollbarThumbY,
  scrollbarTrackHeight,
} from './render/scrollbar-geometry';
import type { TerminalContext } from './terminal-context';

/** The scrollbar hides this long after the last scroll. */
export const SCROLLBAR_HIDE_DELAY_MS = 1500;

/** The scrollbar's fade in and fade out. */
export const SCROLLBAR_FADE_DURATION_MS = 200;

/**
 * The scrollbar's press, drag and visibility. The press listener is added in the capture
 * phase, before SelectionManager's, so a press on the scrollbar never starts a selection.
 */
export class ScrollbarController {
  private dragging = false;
  private dragStartY: number | null = null;
  private dragStartViewportY = 0;
  private visible = false;
  private shownOpacity = 0;
  private hideTimeout?: number;
  // The next frame of each fade still running
  private readonly fadeFrames = new Set<number>();
  private readonly listeners = new DisposableStore();

  /**
   * Adds the container's capture press. `render` renders a frame with the scrollbar at an
   * opacity.
   */
  constructor(
    private readonly terminal: TerminalContext,
    private readonly render: (opacity: number) => void,
    private readonly clock: Clock = browserClock,
  ) {
    this.listeners.add(listen(terminal.element, 'mousedown', this.press, { capture: true }));
  }

  /** The opacity every render paints the scrollbar at: 0 hidden, 1 shown. */
  get opacity(): number {
    return this.shownOpacity;
  }

  /**
   * Adds the document's mouseup, so a drag ends even when released outside the canvas;
   * the terminal adds it after the mouse controller's listeners, and dispose() removes it.
   */
  watchRelease(doc: ListenerTarget): void {
    this.listeners.add(listen(doc, 'mouseup', this.release));
  }

  /**
   * Removes the listeners, the pending auto-hide and a fade's next frame (ADR 065). Calling
   * it again does nothing.
   */
  dispose(): void {
    this.listeners.dispose();
    this.cancelHide();
    for (const id of this.fadeFrames) this.clock.cancelAnimationFrame(id);
    this.fadeFrames.clear();
  }

  /** Moves a drag in progress to `e`; true when there was one and the move is used up. */
  drag(e: MouseEvent): boolean {
    if (!this.dragging) return false;
    this.dragTo(e);
    return true;
  }

  /** Fades the scrollbar in, or keeps it shown, and hides it after a pause unless dragged. */
  show(): void {
    this.cancelHide();
    if (!this.visible) {
      this.visible = true;
      this.shownOpacity = 0;
      this.fade('in');
    } else {
      this.shownOpacity = 1;
    }
    if (!this.dragging) {
      this.hideTimeout = this.clock.setTimeout(() => this.hide(), SCROLLBAR_HIDE_DELAY_MS);
    }
  }

  /** A press in the scrollbar's column: on the thumb it starts a drag, on the track it jumps. */
  private readonly press = (e: MouseEvent): void => {
    const { canvas, renderer, rows, viewportY } = this.terminal;
    const scrollbackLength = this.terminal.engine.getScrollbackLength();
    if (scrollbackLength === 0) return;

    const rect = canvas.getBoundingClientRect();
    // The scrollbar is painted over the rows in view (webtty, ADR 043)
    const mouseY = e.clientY - rect.top - renderer.scrollOffset;
    if (!inScrollbarColumn(e.clientX - rect.left, rect.width)) return;
    e.preventDefault();
    e.stopPropagation();
    // SelectionManager never sees a press on the scrollbar
    e.stopImmediatePropagation();

    const trackHeight = scrollbarTrackHeight(rect.height);
    const thumbHeight = scrollbarThumbHeight(rows, scrollbackLength, trackHeight);
    const thumbY = scrollbarThumbY(viewportY, scrollbackLength, trackHeight, thumbHeight);
    if (mouseY >= thumbY && mouseY <= thumbY + thumbHeight) {
      this.dragging = true;
      this.dragStartY = mouseY;
      this.dragStartViewportY = viewportY;
      // No text selection while dragging
      canvas.style.userSelect = 'none';
      canvas.style.webkitUserSelect = 'none';
    } else {
      // The track: top is the start of the scrollback, bottom the current output
      const scrollFraction = 1 - (mouseY - SCROLLBAR_PADDING) / trackHeight;
      const target = Math.round(scrollFraction * scrollbackLength);
      this.terminal.scrollToLine(Math.max(0, Math.min(scrollbackLength, target)));
    }
  };

  /** The end of a drag: text selection comes back and the auto-hide starts again. */
  private readonly release = (): void => {
    if (!this.dragging) return;
    this.dragging = false;
    this.dragStartY = null;
    const { canvas } = this.terminal;
    canvas.style.userSelect = '';
    canvas.style.webkitUserSelect = '';
    if (this.visible && this.terminal.engine.getScrollbackLength() > 0) this.show();
  };

  /** Moves the view by the thumb's travel since the press, in proportion to the scrollback. */
  private dragTo(e: MouseEvent): void {
    if (this.dragStartY === null) return;
    const { canvas, renderer, rows } = this.terminal;
    const scrollbackLength = this.terminal.engine.getScrollbackLength();
    if (scrollbackLength === 0) return;

    const rect = canvas.getBoundingClientRect();
    const deltaY = e.clientY - rect.top - renderer.scrollOffset - this.dragStartY;
    const trackHeight = scrollbarTrackHeight(rect.height);
    const thumbHeight = scrollbarThumbHeight(rows, scrollbackLength, trackHeight);
    // The thumb moves against the view: thumb down is viewportY down
    const scrollFraction = -deltaY / (trackHeight - thumbHeight);
    const target = this.dragStartViewportY + Math.round(scrollFraction * scrollbackLength);
    this.terminal.scrollToLine(Math.max(0, Math.min(scrollbackLength, target)));
  }

  private hide(): void {
    this.cancelHide();
    if (this.visible) this.fade('out');
  }

  private cancelHide(): void {
    if (this.hideTimeout) {
      this.clock.clearTimeout(this.hideTimeout);
      this.hideTimeout = undefined;
    }
  }

  /**
   * Fades in from 0, or out from the current opacity, over SCROLLBAR_FADE_DURATION_MS,
   * rendering each frame. A fade out ends hidden, with one more render at opacity 0 to clear
   * it. dispose() cancels the next frame (ADR 065).
   */
  private fade(direction: 'in' | 'out'): void {
    const start = this.clock.now();
    const from = this.shownOpacity;
    let frame = 0;
    const animate = () => {
      this.fadeFrames.delete(frame);
      const progress = Math.min((this.clock.now() - start) / SCROLLBAR_FADE_DURATION_MS, 1);
      this.shownOpacity = direction === 'in' ? progress : from * (1 - progress);
      this.render(this.shownOpacity);
      if (progress < 1) {
        frame = this.clock.requestAnimationFrame(animate);
        this.fadeFrames.add(frame);
      } else if (direction === 'out') {
        this.visible = false;
        this.shownOpacity = 0;
        this.render(0);
      }
    };
    animate();
  }
}
