// Sizes the terminal grid to `#terminal` and places the padding around the canvas
// (service, ADR 033, ADR 042, ADR 060). Every resize signal goes through schedule(),
// which coalesces them into one fit per frame; font zoom calls fit() directly.

import { type Disposable, toDisposable } from '../vendor/terminal';
import { fitGrid } from './fit-grid';
import { computeInsets } from './fit-insets';
import { terminalCanvas } from './terminal-canvas';

/** What the fitter reads from and resizes: the vendored `Terminal` in production. */
export interface FitterHost {
  readonly cols: number;
  readonly rows: number;
  resize(cols: number, rows: number): void;
  /** Sends the cell size in device pixels for Ghostty's size reports (ADR 042). */
  syncCellPixelSize(): void;
}

/** The frame scheduler the fitter coalesces on, the window's in production. */
export interface FitterDeps {
  requestAnimationFrame(callback: FrameRequestCallback): number;
  cancelAnimationFrame(id: number): void;
}

/** Fits the grid and the padding, and tells its hooks, in the order added, after each fit. */
export class Fitter implements Disposable {
  private pendingFrame: number | null = null;
  private readonly hooks: (() => void)[] = [];
  private disposed = false;

  constructor(
    private readonly term: FitterHost,
    private readonly container: HTMLElement,
    private readonly padding: number,
    /** The size of a cell in CSS pixels, 0 before the font is measured. */
    private readonly cell: () => { width: number; height: number },
    private readonly deps: FitterDeps,
  ) {}

  /**
   * Runs `hook` after every fit that found the canvas, after the padding is placed: the
   * edge strips, then smooth scroll, which both read the new layout.
   */
  onFitted(hook: () => void): Disposable {
    this.hooks.push(hook);
    return toDisposable(() => {
      const index = this.hooks.indexOf(hook);
      if (index >= 0) this.hooks.splice(index, 1);
    });
  }

  /**
   * Fits now: the grid to the full container less `padding` on every side (#terminal is
   * border-box, so its own padding does not change clientWidth/Height), then the padding
   * around the canvas: top and left are exactly `padding`, what is left over goes to the
   * right and bottom (ADR 033).
   */
  fit(): void {
    this.container.style.padding = `${this.padding}px`;
    const grid = fitGrid(this.container, this.cell(), this.padding);
    if (!grid) return;
    if (grid.cols !== this.term.cols || grid.rows !== this.term.rows) {
      this.term.resize(grid.cols, grid.rows);
    }
    // Every font zoom, font load and DPR change reaches fit(). A grid change has already
    // sent the new cell pixels with resize; this sends them when only the pixels
    // changed, for Ghostty's size reports (ADR 042).
    this.term.syncCellPixelSize();
    const canvas = terminalCanvas(this.container);
    if (!canvas) return;
    const insets = computeInsets(
      Math.max(0, this.container.clientWidth - canvas.offsetWidth),
      Math.max(0, this.container.clientHeight - canvas.offsetHeight),
      this.padding,
    );
    this.container.style.paddingLeft = `${insets.left}px`;
    this.container.style.paddingRight = `${insets.right}px`;
    this.container.style.paddingTop = `${insets.top}px`;
    this.container.style.paddingBottom = `${insets.bottom}px`;
    for (const hook of this.hooks) hook();
  }

  /**
   * Fits on the next frame. ResizeObserver and window `resize` can fire for the same
   * physical change, so the signals of one frame coalesce into one fit.
   */
  schedule(): void {
    if (this.disposed || this.pendingFrame !== null) return;
    this.pendingFrame = this.deps.requestAnimationFrame(() => {
      this.pendingFrame = null;
      this.fit();
    });
  }

  /** Cancels a scheduled fit and drops the hooks. Idempotent. */
  dispose(): void {
    if (this.disposed) return;
    this.disposed = true;
    if (this.pendingFrame !== null) this.deps.cancelAnimationFrame(this.pendingFrame);
    this.pendingFrame = null;
    this.hooks.length = 0;
  }
}
