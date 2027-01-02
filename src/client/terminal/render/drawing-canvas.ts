// Derived from coder/ghostty-web lib/renderer.ts (MIT, see LICENSE and PROVENANCE.md in terminal/).
// The drawing canvas (view): the canvas the rows are drawn on, over the terminal's canvas
// element, which keeps the viewport's place in the layout. Sizes both and notices when the
// browser lost what was on it (webtty, ADR 043).

import { type Disposable, listen } from '../../lifecycle/disposable-store';
import { context2d } from './context-2d';
import type { PaintSettings } from './renderable';

/**
 * Creates the canvas the rows are drawn on, inserted before `element`. Positioned with no
 * offsets, it sits where the element's box starts (its static position), wherever padding
 * moves it. Positioned, it paints over the element, and lets the mouse through to it.
 * (webtty, ADR 043)
 */
export function createDrawingCanvas(
  doc: Pick<Document, 'createElement'>,
  element: HTMLCanvasElement,
): HTMLCanvasElement {
  const canvas = doc.createElement('canvas');
  canvas.style.position = 'absolute';
  canvas.style.pointerEvents = 'none';
  canvas.style.display = 'block';
  element.parentNode?.insertBefore(canvas, element);
  return canvas;
}

/** The two canvases and the context the rows are drawn with. */
export class DrawingCanvas implements Disposable {
  /** Holds the overscan rows too, so it is higher than the element (see ViewportClip). */
  readonly canvas: HTMLCanvasElement;
  readonly ctx: CanvasRenderingContext2D;
  // The browser restored a lost context: the backing store is blank and the context state
  // reset, so the next frame resizes and repaints every row. Frames only draw what changed,
  // so the canvas would stay blank without it
  private contextRestored = false;
  private readonly restored: Disposable;

  /** `element` takes the viewport's place in the layout and gets the mouse; it draws nothing. */
  constructor(
    private readonly element: HTMLCanvasElement,
    private readonly settings: PaintSettings,
    doc: Pick<Document, 'createElement'>,
  ) {
    this.canvas = createDrawingCanvas(doc, element);
    this.ctx = context2d(this.canvas);
    this.restored = listen(this.canvas, 'contextrestored', () => {
      this.contextRestored = true;
    });
  }

  /** Whether the canvas still has the size for `cols` and `total` rows, and its context. */
  fits(cols: number, total: number): boolean {
    const { metrics, devicePixelRatio: dpr } = this.settings;
    return (
      !this.contextRestored &&
      this.canvas.width === Math.round(cols * metrics.width * dpr) &&
      this.canvas.height === Math.round(total * metrics.height * dpr)
    );
  }

  /** Sizes the element for `cols` × `rows` and the canvas for `total` rows, and blanks it. */
  resize(cols: number, rows: number, total: number): void {
    const { element, canvas, ctx } = this;
    const { metrics, theme, devicePixelRatio: dpr } = this.settings;
    const cssWidth = cols * metrics.width;
    const cssHeight = total * metrics.height;
    element.style.width = `${cssWidth}px`;
    element.style.height = `${rows * metrics.height}px`;
    element.width = 0;
    element.height = 0;

    canvas.style.width = `${cssWidth}px`;
    canvas.style.height = `${cssHeight}px`;
    canvas.width = Math.round(cssWidth * dpr);
    canvas.height = Math.round(cssHeight * dpr);
    this.contextRestored = false;

    // Setting the size reset the context
    ctx.scale(dpr, dpr);
    ctx.textBaseline = 'alphabetic';
    ctx.textAlign = 'left';
    ctx.fillStyle = theme.background;
    ctx.fillRect(0, 0, cssWidth, cssHeight);
  }

  /** Blanks the canvas. */
  clear(): void {
    const { canvas, ctx } = this;
    // clearRect first because fillRect composites rather than replaces,
    // so transparent/translucent backgrounds wouldn't clear previous content.
    ctx.clearRect(0, 0, canvas.width, canvas.height);
    ctx.fillStyle = this.settings.theme.background;
    ctx.fillRect(0, 0, canvas.width, canvas.height);
  }

  /** Removes the canvas; the element is the terminal's. */
  dispose(): void {
    this.restored.dispose();
    this.canvas.remove?.();
  }
}
