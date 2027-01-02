// webtty (ADR 061), not from upstream.
// What the Terminal's parts see of it (types): one context instead of the Terminal and
// CanvasRenderer classes, so a part never imports a facade, no import cycle forms, and a
// test passes a fake. A part that needs another part gets that one beside it.

import type { EngineTerminal } from '../../engine/engine-types';
import type { ITerminalOptions } from '../interfaces';
import type { SearchHighlights } from '../search';
import type { ViewportLinkRange } from './terminal-geometry';

/** What the parts reach of the CanvasRenderer. */
export interface RendererView {
  /** The cell size in CSS pixels. */
  readonly charWidth: number;
  readonly charHeight: number;
  getMetrics(): { width: number; height: number };
  /** How far viewport row 0 sits below the canvas top while smooth scrolling (ADR 043). */
  readonly scrollOffset: number;
  /** The scroll offset asked for, which shows from the next frame on (ADR 066). */
  readonly requestedOffset: number;
  setHoveredLinkRange(range: ViewportLinkRange | null): void;
  setSearchHighlights(highlights: SearchHighlights | null): void;
}

/** The terminal as its parts see it; `Terminal` passes itself. */
export interface TerminalContext {
  readonly cols: number;
  readonly rows: number;
  readonly options: Readonly<ITerminalOptions>;
  /** reset() replaces it: read it each time, never keep it. */
  readonly wasmTerm: EngineTerminal;
  readonly renderer: RendererView;
  readonly element: HTMLElement;
  readonly canvas: HTMLCanvasElement;
  readonly textarea: HTMLTextAreaElement;
  /** Lines the view is scrolled back from the bottom; fractional while smooth scrolling. */
  readonly viewportY: number;
  scrollLines(amount: number): void;
  scrollToLine(line: number): void;
  scrollToBottom(): void;
  /** Sends bytes to the app, as onData. */
  send(data: string): void;
}
