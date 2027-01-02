// Derived from coder/ghostty-web lib/renderer.ts (MIT, see LICENSE and PROVENANCE.md in terminal/).
// The canvas renderer (facade): `CanvasRenderer` plans each frame, which canvas rows of the
// overscan band to keep, copy or repaint, and hands the drawing to the painters in render/
// on the context it chooses (ADR 040, ADR 043, ADR 061).

import { DisposableStore, listen, toDisposable } from './lifecycle/disposable-store';
import { AppColors } from './render/app-colors';
import { CellPainter } from './render/cell-painter';
import { DecorationTracker, type SelectionSource } from './render/decoration-tracker';
import { CursorBlink, CursorPainter } from './render/cursor-painter';
import { DEFAULT_THEME } from './render/default-theme';
import { watchDevicePixelRatio, wholeDevicePixelRatio } from './render/device-pixel-ratio';
import { type FontMetrics, measureFont } from './render/font-metrics';
import type {
  DrawCounter,
  IRenderable,
  PaintSettings,
  RendererDeps,
  RendererOptions,
} from './render/renderable';
import {
  changeRow,
  DEFAULT_OVERSCAN,
  invalidateRow,
  nextBand,
  ROW_INVALID,
  shiftedRowStates,
} from './render/row-band';
import { RowRepainter } from './render/row-repainter';
import { ScrollbarPainter } from './render/scrollbar-painter';
import { createDrawingCanvas, ViewportClip, type VisibleArea } from './render/viewport-clip';
import type { SearchHighlights } from './search';

/**
 * Draws the terminal on a canvas of its own that holds `overscan` rows above and below the
 * viewport, moved and clipped to show the viewport's part of it (webtty, ADR 043).
 */
export class CanvasRenderer {
  // The terminal's canvas element: it takes the viewport's place in the layout and gets
  // the mouse events, and draws nothing (webtty, ADR 043)
  private readonly element: HTMLCanvasElement;
  // The canvas the rows are drawn on. It also holds the overscan rows, sits over the
  // element, moved up by a transform, and is clipped to the element's box (webtty, ADR 043)
  private readonly canvas: HTMLCanvasElement;
  private readonly ctx: CanvasRenderingContext2D;
  private readonly document: Pick<Document, 'createElement'>;
  private readonly settings: PaintSettings;
  private readonly counter: DrawCounter = { draws: 0 };
  private readonly decorations = new DecorationTracker();
  private readonly repainter: RowRepainter;
  private readonly cursor: CursorPainter;
  private readonly blink: CursorBlink;
  private readonly scrollbar: ScrollbarPainter;
  /** The default colours the app changed (OSC 10/11/12, DECSCNM), for the embedder (ADR 073). */
  public readonly appColors: AppColors;
  private readonly disposables = new DisposableStore();

  // Canvas row k shows viewport row k - overscan at viewportY `bandY`, so a scroll within
  // the band only moves the canvas (webtty, ADR 043).
  private readonly overscan: number;
  private bandY = 0;
  // ROW_INVALID, ROW_JOINED or ROW_CUT per canvas row. Rows out of view stay invalid
  // until they come into view.
  private rowState: Uint8Array = new Uint8Array(0);
  // The pixel offset below its whole line the viewport shows at, in CSS pixels (ADR 040)
  private requestedScrollOffset = 0;
  private readonly clip: ViewportClip;

  // The canvas no longer matches its rows (theme, font or ratio change); the next frame
  // repaints every row (webtty, ADR 043)
  private canvasStale = false;
  // The browser restored a lost context: the backing store is blank and the context
  // state reset, so the next frame resizes and repaints every row (webtty, ADR 043)
  private contextRestored = false;

  constructor(canvas: HTMLCanvasElement, options: RendererOptions = {}, deps: RendererDeps = {}) {
    this.element = canvas;
    this.document = deps.document ?? document;
    this.canvas = createDrawingCanvas(this.document, canvas);
    const ctx = this.canvas.getContext('2d', { alpha: true });
    if (!ctx) {
      throw new Error('Failed to get 2D rendering context');
    }
    this.ctx = ctx;
    // Frames only draw what changed, so a canvas the browser blanked would stay blank
    // (webtty, ADR 043)
    this.disposables.add(
      listen(this.canvas, 'contextrestored', () => {
        this.contextRestored = true;
      })
    );
    const scratch = this.document.createElement('canvas');

    this.overscan = Math.max(1, Math.floor(options.overscan ?? DEFAULT_OVERSCAN));
    const win = deps.window ?? window;
    this.settings = {
      fontSize: options.fontSize ?? 15,
      fontFamily: options.fontFamily ?? 'monospace',
      theme: { ...DEFAULT_THEME, ...options.theme },
      devicePixelRatio: wholeDevicePixelRatio(win.devicePixelRatio),
      metrics: { width: 0, height: 0, baseline: 0 },
    };
    // Follow ratio changes; the next render() sees the backing-store mismatch and
    // resizes and repaints the canvas.
    const stop = watchDevicePixelRatio(win, (ratio) => {
      this.settings.devicePixelRatio = wholeDevicePixelRatio(ratio);
      this.canvasStale = true;
    });
    this.disposables.add(toDisposable(stop));
    this.settings.metrics = this.measureFont();

    const { theme, unfilledBackground } = options;
    this.appColors = this.disposables.add(new AppColors(this.settings, theme, unfilledBackground));
    const { settings, counter } = this;
    const cells = new CellPainter(settings, this.decorations.frame);
    this.repainter = new RowRepainter(this.canvas, ctx, scratch, cells, settings, counter);
    this.cursor = new CursorPainter(cells, settings, counter);
    this.scrollbar = new ScrollbarPainter(this.canvas, settings, counter);
    this.clip = new ViewportClip(this.canvas);
    this.blink = new CursorBlink(deps.now);
  }

  /** The whole ratio the canvas backing store is drawn at. */
  public get devicePixelRatio(): number {
    return this.settings.devicePixelRatio;
  }

  private measureFont(): FontMetrics {
    const ctx = this.document.createElement('canvas').getContext('2d')!;
    return measureFont(ctx, this.settings.fontSize, this.settings.fontFamily);
  }

  /** Remeasures the font (after it loads or changes); the next frame repaints every row. */
  public remeasureFont(): void {
    this.settings.metrics = this.measureFont();
    this.canvasStale = true;
  }

  /** Sizes the element and the drawing canvas (with its overscan rows) for `cols` × `rows`. */
  public resize(cols: number, rows: number): void {
    this.counter.draws++;
    const { metrics, devicePixelRatio: dpr } = this.settings;
    const cssWidth = cols * metrics.width;
    const cssHeight = rows * metrics.height;

    // Set CSS size (what user sees). The element draws nothing. (webtty, ADR 043)
    this.element.style.width = `${cssWidth}px`;
    this.element.style.height = `${cssHeight}px`;
    this.element.width = 0;
    this.element.height = 0;

    // Set actual canvas size (scaled for DPI). The canvas also holds the overscan rows;
    // render() moves and clips it to show the viewport's rows. (webtty, ADR 043)
    const canvasHeight = (rows + 2 * this.overscan) * metrics.height;
    this.canvas.style.width = `${cssWidth}px`;
    this.canvas.style.height = `${canvasHeight}px`;
    this.canvas.width = Math.round(cssWidth * dpr);
    this.canvas.height = Math.round(canvasHeight * dpr);

    // Scale context to match DPI (setting canvas.width/height resets the context)
    this.ctx.scale(dpr, dpr);

    this.ctx.textBaseline = 'alphabetic';
    this.ctx.textAlign = 'left';

    this.ctx.fillStyle = this.settings.theme.background;
    this.ctx.fillRect(0, 0, cssWidth, canvasHeight);
    this.repainter.freeScratch();
    this.canvasStale = true;
  }

  /**
   * Render the terminal buffer to canvas
   *
   * A scroll within the overscan rows only moves the canvas; one past them moves the
   * canvas content with one drawImage of the canvas onto itself. Only rows that come into
   * view or changed are drawn, and rows out of view are drawn when they come into view.
   * What the element shows is exactly a full redraw of the viewport, plus at a fraction of
   * a line the row above it drawn on its own. `view` is how many lines the viewport is
   * scrolled back. (webtty, ADR 043; see RowRepainter)
   */
  public render(
    engine: IRenderable,
    forceAll: boolean = false,
    view: number = 0,
    scrollbarOpacity: number = 1
  ): void {
    // getCursor() refreshes the engine's state; dirty state persists until clearDirty()
    const cursor = engine.getCursor();
    const cursorOn = this.blink.isOn(cursor.blinking);
    if (this.appColors.follow(engine.getColorOverrides())) this.canvasStale = true;
    const { cols, rows } = engine;
    const scrollbackLength = engine.getScrollbackLength();
    const total = rows + 2 * this.overscan;
    forceAll = this.prepareCanvas(engine, total, forceAll);

    // The row above the viewport shows while it is at a fraction of a line (ADR 040)
    const offset = view < scrollbackLength ? this.clampedScrollOffset() : 0;
    const above = offset > 0 ? 1 : 0;

    this.moveBand(view, above, scrollbackLength, forceAll);
    // The canvas rows of screen row 0 and of viewport row 0
    const origin = this.overscan + this.bandY;
    const top = origin - view;
    const state = this.rowState;
    if (!forceAll) this.changeDirtyRows(engine, origin);
    this.decorations.mark(state, origin, view, cols, scrollbackLength);

    // The cursor is drawn over its cell after the rows. Repaint the cell the last frame's
    // cursor is in now unless the same cursor is drawn there again.
    const drawsCursor = view === 0 && cursor.visible && cursorOn;
    const cursorRow = origin + cursor.y;
    const sameCursor = this.cursor.moveTo(state, origin, drawsCursor ? cursor : null);
    // The scrollbar is painted over the right edge of the rows in view. Rows it no longer
    // covers are repainted, so none keeps the old thumb.
    const paintsScrollbar = scrollbarOpacity > 0;
    this.scrollbar.moveTo(state, origin, paintsScrollbar ? view : null, rows);

    // The engine counts its rows from the oldest in the scrollback
    const rowAt = (k: number) => engine.rowAt(scrollbackLength + k - origin);
    const last = top + rows - 1;
    const repainted = this.repainter.repaintView(state, top - above, top, last, cols, rowAt);

    // Render cursor (only if we're at the bottom, not scrolled). The same cursor over a
    // row that was not repainted is still on the canvas: drawing it again would blend a
    // translucent cursor colour over itself until it is opaque.
    if (drawsCursor && !(sameCursor && !repainted[cursorRow])) {
      this.cursor.paint(this.ctx, cursor, cursorRow, rowAt(cursorRow));
    }
    // Render scrollbar if scrolled or scrollback exists (with opacity for fade effect)
    if (paintsScrollbar) {
      this.scrollbar.paint(this.ctx, view, scrollbackLength, rows, scrollbarOpacity, top);
    }
    this.clip.show(top, offset, rows, total, this.settings.metrics.height);
    this.clip.readLastRow(last, this.counter.draws, cols, rowAt);

    // Always, also after forceAll: flags that persisted could hide the next frame's changes.
    engine.clearDirty();
  }

  /**
   * Invalidates the rows the engine changed, screen row 0 being canvas row `origin`. Lines
   * that moved come with a full redraw, so every other row is as it was drawn.
   */
  private changeDirtyRows(engine: IRenderable, origin: number): void {
    for (let y = 0; y < engine.rows; y++) {
      if (engine.isRowDirty(y)) changeRow(this.rowState, origin + y);
    }
    // Text over a wide character that wrapped to row 0 also changes the blank cell it left
    // at the end of the row above
    if (engine.isRowDirty(0)) invalidateRow(this.rowState, origin - 1);
  }

  /** The requested offset, at most a line: one set for a taller cell (before a font change). */
  private clampedScrollOffset(): number {
    const maxOffset = this.settings.metrics.height - 1 / this.devicePixelRatio;
    return Math.min(this.requestedScrollOffset, maxOffset);
  }

  /**
   * Resizes the canvas when its size, ratio or context no longer match, and sizes the row
   * states; returns whether every row must be repainted.
   */
  private prepareCanvas(engine: IRenderable, total: number, forceAll: boolean): boolean {
    const { cols, rows } = engine;
    // Check if the engine needs a full redraw (e.g., screen change between normal/alternate)
    if (engine.needsFullRedraw()) forceAll = true;
    const { metrics, devicePixelRatio: dpr } = this.settings;
    const needsResize =
      this.contextRestored ||
      this.canvas.width !== Math.round(cols * metrics.width * dpr) ||
      this.canvas.height !== Math.round(total * metrics.height * dpr);
    if (needsResize) {
      this.resize(cols, rows);
      this.contextRestored = false;
      forceAll = true;
    }
    if (this.rowState.length !== total) {
      this.rowState = new Uint8Array(total);
      forceAll = true;
    }
    // A theme, font or ratio change since the last frame changes every row (webtty, ADR 043)
    if (this.canvasStale) {
      forceAll = true;
      this.canvasStale = false;
    }
    return forceAll;
  }

  /**
   * Keeps the canvas rows while the rows in view are among them, else moves the band and
   * copies the rows still in view (see nextBand). With `forceAll`, or when none is, every
   * row is invalid after it.
   */
  private moveBand(
    view: number,
    above: number,
    scrollbackLength: number,
    forceAll: boolean
  ): void {
    const last = this.bandY;
    this.bandY = forceAll ? view : nextBand(last, view, this.overscan, above, scrollbackLength);
    const shift = this.bandY - last;
    if (forceAll || Math.abs(shift) >= this.rowState.length) {
      this.rowState.fill(ROW_INVALID);
    } else if (shift !== 0) {
      this.repainter.shiftRows(shift);
      this.rowState = shiftedRowStates(this.rowState, shift);
    }
  }

  /** Sets the font size; the next frame repaints every row. */
  public setFontSize(size: number): void {
    this.settings.fontSize = size;
    this.remeasureFont();
  }

  /** Sets the font family; the next frame repaints every row. */
  public setFontFamily(family: string): void {
    this.settings.fontFamily = family;
    this.remeasureFont();
  }

  /** The cell size and baseline, a copy. */
  public getMetrics(): FontMetrics {
    return { ...this.settings.metrics };
  }

  /** The terminal's canvas element (needed by SelectionManager). */
  public getCanvas(): HTMLCanvasElement {
    return this.element;
  }

  /**
   * Sets the pixel offset below its whole line the viewport shows at, in CSS pixels
   * snapped to device pixels, for pixel-smooth scrolling. The next frame moves what the
   * element shows by it. (webtty, ADR 040, ADR 043)
   */
  public setScrollOffset(offset: number): void {
    this.requestedScrollOffset = offset;
  }

  /** The offset setScrollOffset last asked for, which the next frame shows. (webtty, ADR 066) */
  public get requestedOffset(): number {
    return this.requestedScrollOffset;
  }

  /**
   * The offset the viewport is shown at, in CSS pixels: viewport row 0 starts
   * this far below the element's top. Hit testing adds it. (webtty, ADR 043)
   */
  public get scrollOffset(): number {
    return this.clip.offset;
  }

  /**
   * The canvas the rows are drawn on and the part of it in view, in canvas pixels; the
   * rest is overscan. `lastLine` is the bottom pixel line of the viewport's last row,
   * which at a fraction of a line is below the part in view. `version` changes whenever
   * the canvas is drawn on, so a copy of its pixels can tell it is stale. (webtty, ADR 043)
   */
  public get visibleArea(): VisibleArea {
    return this.clip.area(this.devicePixelRatio, this.settings.metrics.height, this.counter.draws);
  }

  /** Sets the selection to draw; rows whose selection changed are repainted next frame. */
  public setSelectionManager(manager: SelectionSource): void {
    this.decorations.selection = manager;
  }

  /**
   * The search matches to highlight, or null for none. Rows whose matches change are
   * repainted on the next frame. (webtty, ADR 055)
   */
  public setSearchHighlights(highlights: SearchHighlights | null): void {
    this.decorations.search = highlights;
  }

  /**
   * Set the currently hovered link range for rendering underlines (OSC 8 or regex links)
   * Pass null to clear the hover state
   */
  public setHoveredLinkRange(
    range: { startX: number; startY: number; endX: number; endY: number } | null
  ): void {
    this.decorations.link = range && {
      startCol: range.startX,
      startRow: range.startY,
      endCol: range.endX,
      endRow: range.endY,
    };
  }

  /** Character cell width (for coordinate conversion). */
  public get charWidth(): number {
    return this.settings.metrics.width;
  }

  /** Character cell height (for coordinate conversion). */
  public get charHeight(): number {
    return this.settings.metrics.height;
  }

  /** Clears the entire canvas; the next frame repaints every row. */
  public clear(): void {
    this.counter.draws++;
    // clearRect first because fillRect composites rather than replaces,
    // so transparent/translucent backgrounds wouldn't clear previous content.
    this.ctx.clearRect(0, 0, this.canvas.width, this.canvas.height);
    this.ctx.fillStyle = this.settings.theme.background;
    this.ctx.fillRect(0, 0, this.canvas.width, this.canvas.height);
    this.canvasStale = true;
  }

  /** Stops the ratio watch, removes the drawing canvas and frees the scratch. */
  public dispose(): void {
    this.disposables.dispose();
    this.canvas.remove?.();
    this.repainter.freeScratch();
  }
}
