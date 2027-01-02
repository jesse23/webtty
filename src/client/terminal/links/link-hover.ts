// Derived from coder/ghostty-web lib/terminal.ts (MIT, see LICENSE and PROVENANCE.md in terminal/).
// Links under the mouse (controller): the one under the pointer is underlined, looked for at
// most once a frame, and opened by a click with Ctrl or Cmd (ADR 061).

import { browserClock, type Clock } from '../../lifecycle/clock';
import { type Disposable, DisposableStore, listen } from '../../lifecycle/disposable-store';
import { pointerCell, viewportRowToBufferRow } from '../pointer-cell';
import type { ScrollbarController } from '../scrollbar-controller';
import type { TerminalContext } from '../terminal-context';
import { findLink, type Link } from './find-link';

/** Link hover checks run at most once per this many milliseconds (about 60 fps). */
const MOUSE_MOVE_THROTTLE_MS = 16;

/**
 * Mouse cursor for the terminal surface: 'pointer' over a link, otherwise the
 * platform default arrow. (webtty: upstream used the 'text' I-beam, which reads
 * as editable text over TUI menus and widgets.)
 */
export function mouseCursorFor(link: Link | undefined): 'pointer' | 'default' {
  return link ? 'pointer' : 'default';
}

/** Link hover and click, on the container's move, leave and click. */
export class LinkHover implements Disposable {
  private overLink = false;
  private throttle?: number;
  private pendingMove?: MouseEvent;
  private readonly listeners = new DisposableStore();

  /** `scrollbar` takes a move first while it is dragged. */
  constructor(
    private readonly terminal: TerminalContext,
    private readonly scrollbar: Pick<ScrollbarController, 'drag'>,
    private readonly clock: Clock = browserClock,
  ) {
    const { listeners } = this;
    const container = terminal.element;
    listeners.add(listen(container, 'mousemove', this.move));
    listeners.add(listen(container, 'mouseleave', this.leave));
    listeners.add(listen(container, 'click', this.click));
  }

  /** Removes the listeners and drops a throttled move. Calling it again does nothing. */
  dispose(): void {
    if (this.throttle) {
      this.clock.clearTimeout(this.throttle);
      this.throttle = undefined;
    }
    this.pendingMove = undefined;
    this.listeners.dispose();
  }

  /**
   * A move drags the scrollbar at once, or looks for a link under the pointer at most once
   * a throttle period (16 ms, about a frame), so it never holds up scroll events; the last
   * move inside the period is looked at when it ends.
   */
  private readonly move = (e: MouseEvent): void => {
    if (this.scrollbar.drag(e)) return;
    if (this.throttle) {
      this.pendingMove = e;
      return;
    }
    this.hover(e);
    this.throttle = this.clock.setTimeout(() => {
      this.throttle = undefined;
      if (this.pendingMove) {
        const pending = this.pendingMove;
        this.pendingMove = undefined;
        this.hover(pending);
      }
    }, MOUSE_MOVE_THROTTLE_MS);
  };

  /** The link under the pointer, and the viewport row it is on. */
  private linkAt(e: MouseEvent): { link: Link | undefined; row: number } {
    const { canvas, renderer, engine, viewportY } = this.terminal;
    const rect = canvas.getBoundingClientRect();
    const cell = renderer.getMetrics();
    const { x, y } = pointerCell(e.clientX, e.clientY, rect, cell, renderer.scrollOffset);
    const bufferRow = viewportRowToBufferRow(y, engine.getScrollbackLength(), viewportY);
    return { link: findLink(engine, x, bufferRow), row: y };
  }

  /** Shows the link under the pointer, or that there is none any more. */
  private hover(e: MouseEvent): void {
    const { link, row } = this.linkAt(e);
    if (link || this.overLink) this.setHovered(link, row);
  }

  /** The pointer cursor and the underline of a link on viewport row `row`, or of none. */
  private setHovered(link?: Link, row = 0): void {
    const { element, canvas, renderer, rows } = this.terminal;
    this.overLink = link !== undefined;
    // The cursor on both the container and the canvas
    const cursorStyle = mouseCursorFor(link);
    element.style.cursor = cursorStyle;
    canvas.style.cursor = cursorStyle;
    // The link's own range, OSC 8 or regex (webtty). In the padding the pointer can be on a
    // row that is out of view.
    const inView = link && row >= 0 && row < rows;
    renderer.setHoveredLinkRange(
      inView ? { startCol: link.startCol, startRow: row, endCol: link.endCol, endRow: row } : null,
    );
  }

  /** The pointer left the container: no link is hovered. */
  private readonly leave = (): void => {
    if (this.overLink) this.setHovered();
  };

  /**
   * Opens the link under a Ctrl or Cmd click in a new tab, without an opener; the click
   * does nothing else then. A plain click opens nothing.
   */
  private readonly click = (e: MouseEvent): void => {
    if (!e.ctrlKey && !e.metaKey) return;
    const { link } = this.linkAt(e);
    if (!link) return;
    window.open(link.url, '_blank', 'noopener,noreferrer');
    e.preventDefault();
  };
}
