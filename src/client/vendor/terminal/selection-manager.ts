// Derived from coder/ghostty-web lib/selection-manager.ts (MIT, see LICENSE and PROVENANCE.md in terminal/).
// Text selection (facade): the selection's two ends in screen rows, its text (Ghostty's,
// ADR 050), copy on select, and the mouse gestures that make one: a press and drag, a drag
// past the canvas's edge, double and triple clicks, and a click outside to clear. The
// coordinates, the auto-scroll, the context-menu textarea and the copy are in selection/
// (ADR 043, ADR 051, ADR 057, ADR 061); dispose() releases all of it (ADR 065).

import type { ScreenCell, ScreenRange } from '../engine/engine-types';
import type {
  SelectionCanvasSource,
  SelectionEngineSource,
  SelectionHost,
} from './core/host-types';
import { pointerCell, viewportRowToBufferRow } from './core/terminal-geometry';
import { DisposableStore, type ListenerTarget, listen } from './lifecycle/disposable-store';
import { pressToApp } from './mouse-route';
import type { CellRange } from './render/cell-range';
import {
  AUTO_SCROLL_LINES,
  AutoScroll,
  type AutoScrollTimers,
  edgeDirection,
  extendedEnd,
  type ScrollDirection,
} from './selection/auto-scroll';
import { copyText } from './selection/clipboard-copy';
import { ContextMenuTextarea, type MenuTimers } from './selection/context-menu-textarea';
import {
  outsideRect,
  pastDragThreshold,
  rangeBetween,
  verticalOverflow,
} from './selection/selection-coords';

/** The browser globals the manager uses, injected by tests; production reads the page's. */
export interface SelectionDeps {
  document?: Document;
  timers?: AutoScrollTimers & MenuTimers;
  /** The clipboard a copy goes to; by default the page's, read at each copy. */
  clipboard?: Pick<Clipboard, 'writeText'>;
}

/** Owns the selection: its ends in screen rows, its text and copy, and the drag that makes it. */
export class SelectionManager {
  // The ends in screen rows (0 is the oldest scrollback row), not viewport rows, so the
  // selection stays on its text while the view scrolls
  private ends: ScreenRange | null = null;

  // The press that is selecting: where it began, and whether it moved far enough to be a
  // drag. `ends` is set while there is one.
  private press: { x: number; y: number; isDrag: boolean } | null = null;
  // Where the last press was, so a click that began inside the canvas does not clear
  private downTarget: EventTarget | null = null;

  private readonly canvas: HTMLCanvasElement;
  private readonly autoScroll: AutoScroll;
  private readonly contextMenu: ContextMenuTextarea;
  private readonly listeners = new DisposableStore();

  constructor(
    private readonly terminal: SelectionHost,
    private readonly renderer: SelectionCanvasSource,
    private wasmTerm: SelectionEngineSource,
    private readonly textarea: HTMLTextAreaElement,
    private readonly deps: SelectionDeps = {},
  ) {
    const doc = deps.document ?? document;
    this.canvas = renderer.getCanvas();
    this.contextMenu = new ContextMenuTextarea(textarea, doc, deps.timers);
    this.autoScroll = new AutoScroll((direction) => this.autoScrollStep(direction), deps.timers);
    this.attach(doc);
  }

  /** The selected text, or '' with none. */
  getSelection(): string {
    // Ghostty builds the text as it copies: soft-wrapped rows joined, trailing spaces
    // trimmed, spacer cells skipped. (ADR 050)
    return this.ends ? this.wasmTerm.selectionText(this.ends.start, this.ends.end) : '';
  }

  /** Whether there is a selection; a press is none until it is a drag, so a click never flashes. */
  hasSelection(): boolean {
    return this.ends !== null && (this.press?.isDrag ?? true);
  }

  /** Copies the selection to the clipboard; false when there was no text to copy. */
  copySelection(): boolean {
    if (!this.hasSelection()) return false;
    const text = this.getSelection();
    if (!text) return false;
    copyText(text, this.textarea, this.deps.clipboard ?? navigator.clipboard);
    return true;
  }

  /**
   * Clears the selection and ends a drag in progress. The render loop picks up the change
   * and redraws the rows that were selected.
   */
  clearSelection(): void {
    if (!this.hasSelection()) return;
    this.ends = null;
    this.endDrag();
  }

  /** Reads the engine that a reset made; what was selected were rows of the old one. (webtty) */
  engineReplaced(engine: SelectionEngineSource): void {
    this.wasmTerm = engine;
    this.ends = null;
    this.endDrag();
  }

  /**
   * The selection in viewport rows, not clamped to the viewport: rows above it are
   * negative. The renderer also draws rows out of view. (webtty, ADR 043)
   */
  getSelectionRange(): CellRange | null {
    return this.ends && rangeBetween(this.ends.start, this.ends.end, this.toScreenRow(0));
  }

  /**
   * Releases everything it added: the auto-scroll, every gesture listener and the context
   * menu's wait and close listeners (ADR 065). Calling it again does nothing.
   */
  dispose(): void {
    this.autoScroll.scroll(0);
    this.listeners.dispose();
    this.contextMenu.dispose();
  }

  /**
   * Shows the browser's menu on the textarea at the pointer, holding the selection, so
   * the menu offers Copy and Paste. The terminal calls it when a right-click shows the
   * menu (webtty: upstream listened to every contextmenu itself, ADR 051).
   */
  prepareContextMenu(e: MouseEvent): void {
    this.contextMenu.show(e, this.hasSelection() ? this.getSelection() : '');
  }

  /** Adds the listeners in upstream's order, which the listener snapshot pins (ADR 064). */
  private attach(doc: Document): void {
    const { canvas, listeners } = this;
    const on = (target: ListenerTarget, type: string, handle: (e: MouseEvent) => void) =>
      listeners.add(listen(target, type, (e) => handle(e as MouseEvent)));
    on(canvas, 'mousedown', (e) => this.canvasDown(e));
    on(canvas, 'mousemove', (e) => this.canvasMove(e));
    on(canvas, 'mouseleave', (e) => {
      if (!this.press) return;
      // Leaving the canvas mid-drag scrolls toward the side it left by
      const direction = verticalOverflow(canvas.getBoundingClientRect(), e.clientY);
      if (direction !== 0) this.autoScroll.scroll(direction);
    });
    on(canvas, 'mouseenter', () => this.autoScroll.scroll(0));
    on(doc, 'mousemove', (e) => this.documentMove(e));
    on(doc, 'mousedown', (e) => {
      this.downTarget = e.target;
    });
    // A release on the document, not the canvas, so one outside the canvas ends the drag
    on(doc, 'mouseup', () => this.release());
    on(canvas, 'click', (e) => this.multiClick(e));
    on(doc, 'click', (e) => this.documentClick(e));
  }

  /** A left press starts a selection in place of the old one; it focuses the terminal first. */
  private canvasDown(e: MouseEvent): void {
    if (e.button !== 0) return;
    // The canvas has no tabindex; its parent, the container, takes keyboard focus
    this.canvas.parentElement?.focus();
    // A press the app takes starts no selection and leaves the current one; Shift selects
    // here instead. (webtty, ADR 051)
    if (this.appTakesPress(e)) return;
    const point = this.pointAt(e.offsetX, e.offsetY);
    this.ends = { start: point, end: point };
    this.press = { x: e.offsetX, y: e.offsetY, isDrag: false };
  }

  /** A drag on the canvas moves the selection's end and scrolls near the edges. */
  private canvasMove(e: MouseEvent): void {
    if (!this.dragging(e.offsetX, e.offsetY)) return;
    this.extendTo(this.pointAt(e.offsetX, e.offsetY));
    this.autoScroll.scroll(edgeDirection(e.offsetY, this.canvas.clientHeight));
  }

  /**
   * A drag outside the canvas scrolls when above or below it; when not scrolling, the
   * selection's end follows the pointer clamped to the canvas edge. While scrolling, the
   * scroll step extends the selection instead.
   */
  private documentMove(e: MouseEvent): void {
    if (!this.press) return;
    const rect = this.canvas.getBoundingClientRect();
    const x = e.clientX - rect.left;
    const y = e.clientY - rect.top;
    if (!this.dragging(x, y) || !outsideRect(rect, e.clientX, e.clientY)) return;
    const direction = verticalOverflow(rect, e.clientY);
    this.autoScroll.scroll(direction);
    if (direction === 0) this.extendTo(this.pointAt(x, y));
  }

  /** Whether the press is a drag: from the first time the pointer (x, y) is far enough away on. */
  private dragging(x: number, y: number): boolean {
    const { press } = this;
    if (!press) return false;
    press.isDrag ||= pastDragThreshold(x - press.x, y - press.y, this.renderer.charWidth);
    return press.isDrag;
  }

  /** The release ends the drag; a press that never became a drag clears the selection. */
  private release(): void {
    const { press } = this;
    if (!press) return;
    this.endDrag();
    if (press.isDrag) this.selectionMade();
    else this.clearSelection();
  }

  /**
   * A double click selects a word and a triple click a line, by Ghostty's rules (ADR 050);
   * with Ctrl or Cmd, a triple click selects the command's output (webtty, ADR 057).
   * `detail` is the browser's click count. Not while the app takes the press (webtty, ADR 051).
   */
  private multiClick(e: MouseEvent): void {
    if (e.detail < 2 || this.appTakesPress(e)) return;
    const range = this.clickRange(this.pointAt(e.offsetX, e.offsetY), e);
    if (!range) return;
    this.ends = range;
    this.selectionMade();
  }

  private clickRange(cell: ScreenCell, e: MouseEvent): ScreenRange | null {
    if (e.detail === 2) return this.wasmTerm.selectWord(cell);
    return e.ctrlKey || e.metaKey
      ? this.wasmTerm.selectOutput(cell)
      : this.wasmTerm.selectLine(cell);
  }

  /**
   * A click with both its press and release outside the canvas clears the selection, so
   * clicking anywhere else deselects; one ending a drag that began inside does not.
   */
  private documentClick(e: MouseEvent): void {
    if (this.press) return;
    const inside = (target: EventTarget | null) => this.canvas.contains(target as Node | null);
    if (!inside(this.downTarget) && !inside(e.target)) this.clearSelection();
  }

  /** One auto-scroll step: scroll, then extend the selection to the newly visible edge. */
  private autoScrollStep(direction: ScrollDirection): void {
    this.terminal.scrollLines(AUTO_SCROLL_LINES * direction);
    if (!this.ends) return;
    const { rows, cols } = this.wasmTerm.getDimensions();
    const top = this.toScreenRow(0);
    const view = { top, bottom: top + rows - 1, lastCol: cols - 1 };
    const end = extendedEnd(this.ends.end, direction, view);
    if (end) this.extendTo(end);
  }

  /** Moves the selection's moving end. */
  private extendTo(end: ScreenCell): void {
    if (this.ends) this.ends = { start: this.ends.start, end };
  }

  /** Ends a drag in progress, so later moves and the release change nothing. */
  private endDrag(): void {
    this.press = null;
    this.autoScroll.scroll(0);
  }

  /**
   * A mouse selection is made: with the terminal's copyOnSelect on, copy it, building
   * its text once, and clear it, as Claude Code and pi do with their own selections. (webtty)
   */
  private selectionMade(): void {
    if (!this.terminal.options.copyOnSelect) return;
    this.copySelection();
    this.clearSelection();
  }

  /** Whether the app takes a press: it tracks the mouse and Shift is up (webtty, ADR 051). */
  private appTakesPress(e: MouseEvent): boolean {
    return pressToApp(this.wasmTerm.hasMouseTracking(), e.shiftKey);
  }

  /** The cell under a canvas-relative pixel position, the nearest one for a position outside. */
  private pointAt(x: number, y: number): ScreenCell {
    const cell = pointerCell(x, y, { left: 0, top: 0 }, this.renderer);
    const clamp = (at: number, count: number) => Math.max(0, Math.min(at, count - 1));
    return {
      col: clamp(cell.x, this.terminal.cols),
      row: this.toScreenRow(clamp(cell.y, this.terminal.rows)),
    };
  }

  /** The screen row shown on a viewport row. */
  private toScreenRow(viewportRow: number): number {
    const scrollback = this.wasmTerm.getScrollbackLength();
    return viewportRowToBufferRow(viewportRow, scrollback, this.terminal.getViewportY());
  }
}
