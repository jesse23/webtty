// Derived from coder/ghostty-web lib/renderer.ts (MIT, see LICENSE and PROVENANCE.md in terminal/).
// What the canvas renderer reads and what its painters share (types): its options and
// deps, the engine's terminal, the paint settings, the draw counter and the frame's
// decorations. The render parts import these instead of each other or the facade (ADR 061).

import type { EngineTerminal } from '../../engine/engine-types';
import type { ITheme } from '../terminal-options';
import type { HighlightSpan } from './search-highlights';
import type { CellRange } from '../cell-range';
import type { PaintTheme } from './default-theme';
import type { FontMetrics } from './font-metrics';

/** What a frame reads of the engine's terminal. */
export type IRenderable = Pick<
  EngineTerminal,
  | 'cols'
  | 'rows'
  | 'getCursor'
  | 'getColorOverrides'
  | 'needsFullRedraw'
  | 'isRowDirty'
  | 'clearDirty'
  | 'getScrollbackLength'
  | 'rowAt'
>;

/**
 * What every painter draws with, shared by reference so a font, theme or ratio change
 * made on the renderer reaches them all at once. (webtty, ADR 061)
 */
export interface PaintSettings {
  fontSize: number;
  fontFamily: string;
  metrics: FontMetrics;
  /** The configured colours, with the default ones the app changed over them (ADR 073). */
  theme: PaintTheme;
  /**
   * The cell background (0xRRGGBB) left unfilled, so the row's background shows: the app's
   * own default background while it set one, else the option, else black. (webtty, ADR 073)
   */
  unfilledBackground?: number;
  /** The whole ratio the canvas backing store is drawn at. */
  devicePixelRatio: number;
}

/**
 * Counts the calls that draw on the canvas: the renderer and the parts that draw for it bump
 * it, so its `visibleArea.version` changes whenever the pixels may have. (webtty, ADR 043)
 */
export interface DrawCounter {
  draws: number;
}

/**
 * What one frame draws over the cells' own colours, in canvas rows: the selection, the
 * search match spans per canvas row, and the hovered link's range. The renderer sets it
 * before it paints a row. (webtty, ADR 043, ADR 055)
 */
export interface FrameDecorations {
  selection: CellRange | null;
  searchSpans: (HighlightSpan[] | undefined)[];
  link: CellRange | null;
}

/** What a terminal configures the renderer with. */
export interface RendererOptions {
  fontSize?: number; // Default: 15
  fontFamily?: string; // Default: 'monospace'
  theme?: ITheme;
  /** PaintSettings' `unfilledBackground` while the app set no background (webtty, ADR 078) */
  unfilledBackground?: number;
  // Rows drawn above and below the viewport. Default: DEFAULT_OVERSCAN (webtty, ADR 043)
  overscan?: number;
}

/**
 * The globals the renderer uses, injectable for tests; each defaults to the browser's.
 * (webtty, ADR 061)
 */
export interface RendererDeps {
  /** Creates the drawing, scratch and font-measuring canvases, in that order. */
  document?: Pick<Document, 'createElement'>;
  /** Read for the ratio, which is rounded up, and watched for its changes. */
  window?: Pick<Window, 'devicePixelRatio' | 'matchMedia'>;
  /** The cursor blink's clock, in ms: `performance.now()` by default. */
  now?: () => number;
}
