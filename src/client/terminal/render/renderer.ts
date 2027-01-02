// Derived from coder/ghostty-web lib/renderer.ts (MIT, see LICENSE and PROVENANCE.md in terminal/).
// The canvas renderer (facade): `CanvasRenderer` plans each frame, which canvas rows of the
// overscan band to keep, copy or repaint, and hands the drawing to the painters beside it
// on the context it chooses (ADR 040, ADR 043, ADR 061).

import { DisposableStore, toDisposable } from '../../lifecycle/disposable-store';
import type { CellRange } from '../cell-range';
import { AppColors } from './app-colors';
import { CellPainter } from './cell-painter';
import { context2d } from './context-2d';
import { CursorBlink, CursorPainter } from './cursor-painter';
import { DecorationTracker, type SelectionSource } from './decoration-tracker';
import { DEFAULT_THEME } from './default-theme';
import { watchDevicePixelRatio, wholeDevicePixelRatio } from './device-pixel-ratio';
import { DrawingCanvas } from './drawing-canvas';
import { type FontMetrics, measureFont } from './font-metrics';
import { OverscanBand } from './overscan-band';
import type {
  DrawCounter,
  IRenderable,
  PaintSettings,
  RendererDeps,
  RendererOptions,
} from './renderable';
import { DEFAULT_OVERSCAN } from './row-band';
import { RowRepainter } from './row-repainter';
import { ScrollbarPainter } from './scrollbar-painter';
import type { SearchHighlights } from './search-highlights';
import { ViewportClip, type VisibleArea } from './viewport-clip';

/**
 * Draws the terminal on a canvas of its own that holds `overscan` rows above and below the
 * viewport, moved and clipped to show the viewport's part of it (webtty, ADR 043).
 */
export class CanvasRenderer {
  private readonly document: Pick<Document, 'createElement'>;
  private readonly surface: DrawingCanvas;
  private readonly band: OverscanBand;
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

  // The pixel offset below its whole line the viewport shows at, in CSS pixels (ADR 040)
  private requestedScrollOffset = 0;
  private readonly clip: ViewportClip;

  // The canvas no longer matches its rows (theme, font or ratio change); the next frame
  // repaints every row (webtty, ADR 043)
  private canvasStale = false;

  constructor(canvas: HTMLCanvasElement, options: RendererOptions = {}, deps: RendererDeps = {}) {
    this.document = deps.document ?? document;
    this.band = new OverscanBand(Math.max(1, Math.floor(options.overscan ?? DEFAULT_OVERSCAN)));
    const win = deps.window ?? window;
    this.settings = {
      fontSize: options.fontSize ?? 15,
      fontFamily: options.fontFamily ?? 'monospace',
      theme: { ...DEFAULT_THEME, ...options.theme },
      devicePixelRatio: wholeDevicePixelRatio(win.devicePixelRatio),
      metrics: { width: 0, height: 0, baseline: 0 },
    };
    this.surface = this.disposables.add(new DrawingCanvas(canvas, this.settings, this.document));
    const scratch = this.document.createElement('canvas');
    // Follow ratio changes; the next render() sees the backing-store mismatch and
    // resizes and repaints the canvas.
    const stop = watchDevicePixelRatio(win, (ratio) => {
      this.settings.devicePixelRatio = wholeDevicePixelRatio(ratio);
    });
    this.disposables.add(toDisposable(stop));
    this.settings.metrics = this.measureFont();

    const { theme, unfilledBackground } = options;
    this.appColors = this.disposables.add(new AppColors(this.settings, theme, unfilledBackground));
    const { settings, counter, surface } = this;
    const cells = new CellPainter(settings, this.decorations.frame);
    this.repainter = new RowRepainter(
      surface.canvas,
      surface.ctx,
      scratch,
      cells,
      settings,
      counter,
    );
    this.cursor = new CursorPainter(cells, settings, counter);
    this.scrollbar = new ScrollbarPainter(surface.canvas, settings, counter);
    this.clip = new ViewportClip(surface.canvas);
    this.blink = new CursorBlink(deps.now);
  }

  /** The whole ratio the canvas backing store is drawn at. */
  public get devicePixelRatio(): number {
    return this.settings.devicePixelRatio;
  }

  private measureFont(): FontMetrics {
    const ctx = context2d(this.document.createElement('canvas'));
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
    this.surface.resize(cols, rows, this.band.rowsFor(rows));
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
    scrollbarOpacity: number = 1,
  ): void {
    // getCursor() refreshes the engine's state; dirty state persists until clearDirty()
    const cursor = engine.getCursor();
    const cursorOn = this.blink.isOn(cursor.blinking);
    if (this.appColors.follow(engine.getColorOverrides())) this.canvasStale = true;
    const { cols, rows } = engine;
    const scrollbackLength = engine.getScrollbackLength();
    const total = this.band.rowsFor(rows);
    const all = this.prepareCanvas(cols, rows, total) || forceAll || engine.needsFullRedraw();

    // The row above the viewport shows while it is at a fraction of a line (ADR 040)
    const offset = view < scrollbackLength ? this.clampedScrollOffset() : 0;
    const above = offset > 0 ? 1 : 0;

    const shift = this.band.moveTo(view, above, scrollbackLength, all);
    if (shift !== 0) this.repainter.shiftRows(shift);
    if (!all) this.band.changeDirtyRows(engine);
    // The canvas rows of screen row 0 and of viewport row 0
    const { state, origin } = this.band;
    const top = origin - view;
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
      this.cursor.paint(this.surface.ctx, cursor, cursorRow, rowAt(cursorRow));
    }
    // Render scrollbar if scrolled or scrollback exists (with opacity for fade effect)
    if (paintsScrollbar) {
      this.scrollbar.paint(this.surface.ctx, view, scrollbackLength, rows, scrollbarOpacity, top);
    }
    this.clip.show(top, offset, rows, total, this.settings.metrics.height);
    this.clip.readLastRow(last, this.counter.draws, cols, rowAt);

    // Always, also after forceAll: flags that persisted could hide the next frame's changes.
    engine.clearDirty();
  }

  /** The requested offset, at most a line: one set for a taller cell (before a font change). */
  private clampedScrollOffset(): number {
    const maxOffset = this.settings.metrics.height - 1 / this.devicePixelRatio;
    return Math.min(this.requestedScrollOffset, maxOffset);
  }

  /**
   * Resizes the canvas when its size, ratio or context no longer match, and the band with
   * it; returns whether every row must be repainted.
   */
  private prepareCanvas(cols: number, rows: number, total: number): boolean {
    if (!this.surface.fits(cols, total)) this.resize(cols, rows);
    const resized = this.band.setRows(total);
    // A new size, theme, font or ratio since the last frame changes every row (webtty, ADR 043)
    const stale = this.canvasStale;
    this.canvasStale = false;
    return resized || stale;
  }

  /** Sets the font size; the next frame repaints every row. */
  public setFontSize(size: number): void {
    this.settings.fontSize = size;
    this.remeasureFont();
  }

  /** The cell size and baseline, a copy. */
  public getMetrics(): FontMetrics {
    return { ...this.settings.metrics };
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

  /** The hovered link's cells to underline (OSC 8 or regex), in viewport rows; null for none. */
  public setHoveredLinkRange(range: CellRange | null): void {
    this.decorations.link = range;
  }

  /** Clears the entire canvas; the next frame repaints every row. */
  public clear(): void {
    this.counter.draws++;
    this.surface.clear();
    this.canvasStale = true;
  }

  /** Stops the ratio watch, removes the drawing canvas and frees the scratch. */
  public dispose(): void {
    this.disposables.dispose();
    this.repainter.freeScratch();
  }
}
