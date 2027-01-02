// Derived from coder/ghostty-web lib/terminal.ts (MIT, see LICENSE and PROVENANCE.md in terminal/).
// The terminal's own mouse handling (controller): link hover, throttled to a frame, and
// link clicks; the mouse reports' encoding (ADR 049); and the one right-click route
// (ADR 051). Moved out of terminal.ts (ADR 061).

import { type MouseEventReport, mouseReportText } from './mouse-report';
import { type Disposable, DisposableStore, listen } from '../../lifecycle/disposable-store';
import { findLink, type Link } from '../links/find-link';
import { MenuSource, rightClickAction } from './right-click';
import { browserClock, type Clock } from '../../lifecycle/clock';
import type { ScrollbarController } from '../scrollbar-controller';
import type { TerminalContext } from '../terminal-context';
import {
  cellDevicePixels,
  mouseCursorFor,
  mouseSurface,
  pointerCell,
  viewportRowToBufferRow,
} from '../terminal-geometry';

/** Link hover checks run at most once per this many milliseconds (about 60 fps). */
const MOUSE_MOVE_THROTTLE_MS = 16;

/** The selection calls a right-click makes (SelectionManager, ADR 051). */
export interface MenuSelection {
  getSelection(): string;
  copySelection(): boolean;
  clearSelection(): void;
  /** Readies the textarea under the pointer so the browser menu offers Copy. */
  prepareContextMenu(e: MouseEvent): void;
}

/** Where the mouse's events go, besides the app. */
export interface MouseTargets {
  readonly selection: MenuSelection;
  /** A drag in progress takes a move first. */
  readonly scrollbar: Pick<ScrollbarController, 'drag'>;
  /** A right-click asks to paste (onPasteRequest). */
  requestPaste(): void;
}

/**
 * Link hover and click, the mouse report encoder and the context menu, on the listeners
 * the terminal adds after its scrollbar press: move, leave, click, then the menu's
 * press, key and contextmenu.
 */
export class MouseController implements Disposable {
  private overLink = false;
  private throttle?: number;
  private pendingMove?: MouseEvent;
  // Whether a contextmenu came from a button or the keyboard (webtty, ADR 051)
  private readonly menuSource = new MenuSource();
  private readonly listeners = new DisposableStore();

  /** Adds the container's listeners, in their fixed order. */
  constructor(
    private readonly terminal: TerminalContext,
    private readonly targets: MouseTargets,
    private readonly clock: Clock = browserClock,
  ) {
    const { listeners } = this;
    const container = terminal.element;
    listeners.add(listen(container, 'mousemove', this.move));
    listeners.add(listen(container, 'mouseleave', this.leave));
    listeners.add(listen(container, 'click', this.click));
    // Every right-click and keyboard menu goes through contextMenu (webtty, ADR 051)
    listeners.add(listen(container, 'mousedown', this.menuPress, { capture: true }));
    listeners.add(listen(container, 'keydown', this.menuKey, { capture: true }));
    listeners.add(listen(container, 'contextmenu', this.contextMenu, { capture: true }));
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
   * A mouse report at a client position, encoded by the engine's mouse encoder in the app's
   * tracking mode and format (`mouseSurface`, `mouseReportText`), or '' when the app does
   * not get one. (webtty, ADR 049)
   */
  encode(event: MouseEventReport): string {
    const { canvas, element, renderer, engine, cols, rows } = this.terminal;
    const metrics = renderer.getMetrics();
    const rect = canvas.getBoundingClientRect();
    const { geometry, x, y } = mouseSurface(
      event.clientX,
      event.clientY,
      {
        left: rect.left,
        // Viewport row 0 starts the scroll offset below the canvas top (ADR 043)
        top: rect.top + renderer.scrollOffset,
        cols,
        rows,
        cellWidth: metrics.width,
        cellHeight: metrics.height,
      },
      element.getBoundingClientRect(),
      cellDevicePixels(metrics),
    );
    engine.setMouseGeometry(geometry);
    const { clientX: _x, clientY: _y, ...input } = event;
    return mouseReportText(engine.encodeMouse({ ...input, x, y }));
  }

  /**
   * A move drags the scrollbar at once, or looks for a link under the pointer at most once
   * a throttle period (16 ms, about a frame), so it never holds up scroll events; the last
   * move inside the period is looked at when it ends.
   */
  private readonly move = (e: MouseEvent): void => {
    if (this.targets.scrollbar.drag(e)) return;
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

  private readonly menuPress = (e: MouseEvent): void => {
    this.menuSource.press(e);
  };

  private readonly menuKey = (): void => {
    this.menuSource.key();
  };

  /**
   * The one place a right-click or a keyboard menu is handled. A right button the app
   * takes (it tracks the mouse, Shift is up) is the app's: its press and release were
   * reported, and the menu is cancelled. Otherwise `rightClickBehavior` decides: the
   * browser menu, copy and clear the selection, paste, or nothing. (webtty: upstream
   * always showed the menu, from the selection manager, ADR 051)
   */
  private readonly contextMenu = (e: MouseEvent): void => {
    const { selection } = this.targets;
    const behavior = this.terminal.options.rightClickBehavior;
    const action = rightClickAction({
      tracking: this.terminal.engine.hasMouseTracking(),
      shiftKey: e.shiftKey,
      fromKeyboard: this.menuSource.fromKeyboard(e),
      behavior,
      hasSelection: behavior === 'copyPaste' && selection.getSelection() !== '',
    });
    if (action === 'menu') {
      selection.prepareContextMenu(e);
      return;
    }
    e.preventDefault();
    if (action === 'copy') {
      selection.copySelection();
      selection.clearSelection();
    } else if (action === 'paste') {
      this.targets.requestPaste();
    }
  };
}
