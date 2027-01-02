// Derived from coder/ghostty-web lib/renderer.ts (MIT, see LICENSE and PROVENANCE.md in terminal/).
// The cursor (objects): CursorBlink tells whether it is on, from an injected clock, and
// CursorPainter draws its shape over its cell and tracks where the last frame drew it, so
// a frame repaints the old cell and never blends a translucent cursor over itself (ADR 061).

import type { EngineRow, RenderStateCursor } from '../../engine/cell-types';
import type { CellPainter } from './cell-painter';
import type { DrawCounter, PaintSettings } from './renderable';
import { invalidateRow } from './row-band';

/** The blink half-period, as xterm.js uses. */
export const CURSOR_BLINK_INTERVAL_MS = 530;

/** Tells on each frame whether the cursor is on: always, or every other interval of a blink. */
export class CursorBlink {
  // When the cursor began to blink (undefined: it is steady)
  private since?: number;

  constructor(private readonly now: () => number = () => performance.now()) {}

  /** Whether a cursor that is `blinking`, or steady, is on now. */
  isOn(blinking: boolean): boolean {
    if (!blinking) {
      this.since = undefined;
      return true;
    }
    const now = this.now();
    this.since ??= now;
    return Math.floor((now - this.since) / CURSOR_BLINK_INTERVAL_MS) % 2 === 0;
  }
}

/** Draws the engine's cursor and remembers the one it drew (webtty, ADR 049). */
export class CursorPainter {
  // The cursor the last frame drew (null: none), its row a screen row, which a scroll does
  // not change
  private drawn: RenderStateCursor | null = null;

  constructor(
    private readonly cells: Pick<CellPainter, 'paintCellText'>,
    private readonly settings: PaintSettings,
    private readonly counter: DrawCounter,
  ) {}

  /**
   * Invalidates the row the last frame's cursor is in unless the same one is drawn there
   * again, and returns whether it is. `next` is this frame's (null: not drawn), and `origin`
   * the canvas row of screen row 0.
   */
  moveTo(state: Uint8Array, origin: number, next: RenderStateCursor | null): boolean {
    const last = this.drawn;
    this.drawn = next;
    if (!last) return false;
    const same = next?.x === last.x && next.y === last.y && next.style === last.style;
    if (!same) invalidateRow(state, origin + last.y);
    return same;
  }

  /**
   * Render `cursor` at canvas row `y`, which shows `row`; the block cursor draws the cell's
   * character again in the accent colour.
   */
  paint(
    ctx: CanvasRenderingContext2D,
    cursor: RenderStateCursor,
    y: number,
    row: EngineRow | null,
  ): void {
    this.counter.draws++;
    const { x, style } = cursor;
    const { metrics, theme } = this.settings;
    const cursorX = x * metrics.width;
    const cursorY = y * metrics.height;
    ctx.fillStyle = theme.cursor;
    switch (style) {
      case 'block': {
        ctx.fillRect(cursorX, cursorY, metrics.width, metrics.height);
        if (row) {
          ctx.save();
          ctx.beginPath();
          ctx.rect(cursorX, cursorY, metrics.width, metrics.height);
          ctx.clip();
          this.cells.paintCellText(ctx, row, row.cells[x], x, y, theme.cursorAccent);
          ctx.restore();
        }
        break;
      }
      case 'underline': {
        // Underline at bottom of cell
        const underlineHeight = Math.max(2, Math.floor(metrics.height * 0.15));
        const underlineY = cursorY + metrics.height - underlineHeight;
        ctx.fillRect(cursorX, underlineY, metrics.width, underlineHeight);
        break;
      }
      case 'bar': {
        // Vertical bar at left of cell
        const barWidth = Math.max(2, Math.floor(metrics.width * 0.15));
        ctx.fillRect(cursorX, cursorY, barWidth, metrics.height);
        break;
      }
    }
  }
}
