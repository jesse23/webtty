// webtty (ADR 079), not from upstream.
// The terminal on Blood's pkg/vt (facade): `GhosttyTerminal` over the wasm
// beside it, so that the renderer and the rest run on either engine. Each part has a class of
// its own in this folder.

import {
  DirtyState,
  type GhosttyCell,
  type PlaceholderCell,
  type RenderStateCursor,
} from '../engine/cell-types';
import {
  DEFAULT_SCROLLBACK_LINES,
  FALLBACK_BACKGROUND,
  FALLBACK_FOREGROUND,
} from '../engine/engine-defaults';
import type {
  ColorOverrides,
  ConfigColors,
  GhosttyTerminal,
  GhosttyTerminalConfig,
  MouseGeometry,
  MouseInput,
  ScreenCell,
  ScreenRange,
  SearchState,
  TerminalEffects,
} from '../engine/engine-types';
import { copyRow, graphemeOf } from '../engine/row-ref';
import { BloodContext, type BloodExports, NONE } from './blood-context';
import { BloodEffects } from './blood-effects';
import { BloodMarks } from './blood-marks';
import { BloodMouse, type MouseProtocol } from './blood-mouse';
import { BloodScreen } from './blood-screen';
import { BloodSearch } from './blood-search';
import { BloodSelection } from './blood-selection';

/** Ghostty's ANSI colours, for the ones that a theme leaves unset. */
const ANSI = [
  0x1d1f21, 0xcc6666, 0xb5bd68, 0xf0c674, 0x81a2be, 0xb294bb, 0x8abeb7, 0xc5c8c6, 0x666666,
  0xd54e53, 0xb9ca4a, 0xe7c547, 0x7aa6da, 0xc397d8, 0x70c0b1, 0xeaeaea,
];
const CURSOR_SHAPES = { block: 0, underline: 1, bar: 2 } as const;

/** A terminal on Blood's pkg/vt. */
export class BloodTerminal implements GhosttyTerminal {
  private readonly ctx: BloodContext;
  private readonly screen: BloodScreen;
  private readonly marks: BloodMarks;
  private readonly selection: BloodSelection;
  private readonly search: BloodSearch;
  private readonly mouse = new BloodMouse();
  private readonly effects: BloodEffects;
  private readonly pull: boolean;
  private cellWidth = 0;
  private cellHeight = 0;
  private pinned: number | null = null;
  private readonly tracked = new Map<number, bigint>();
  private nextTracked = 1;

  constructor(ex: BloodExports, cols: number, rows: number, config: GhosttyTerminalConfig = {}) {
    this.ctx = new BloodContext(ex, cols, rows, config.scrollbackLines ?? DEFAULT_SCROLLBACK_LINES);
    this.screen = new BloodScreen(this.ctx);
    this.marks = new BloodMarks(this.ctx, this.screen);
    this.selection = new BloodSelection(this.ctx, this.screen, this.marks);
    this.search = new BloodSearch(this.ctx, this.screen);
    this.effects = new BloodEffects(this.ctx, config, () => this.screen.recolored());
    this.pull = config.resizePullScrollback ?? true;
    this.setDefaultCursor(config.cursorStyle ?? 'block', config.cursorBlink ?? false);
    this.setColors(config);
    this.setColorScheme(config.colorScheme);
  }

  get cols(): number {
    return this.ctx.cols;
  }
  get rows(): number {
    return this.ctx.rows;
  }

  // Lifecycle

  write(data: string | Uint8Array): void {
    this.ctx.callWith(
      'vtw_write',
      typeof data === 'string' ? new TextEncoder().encode(data) : data,
    );
    this.changed();
  }

  writeUntilGround(data: Uint8Array): number | null {
    const consumed = this.ctx.callWith('vtw_write_ground', data);
    this.changed();
    return consumed === NONE ? null : consumed;
  }

  private changed(): void {
    this.ctx.generation++;
    this.effects.drain();
  }

  resize(cols: number, rows: number, cellWidthPx?: number, cellHeightPx?: number): void {
    const { ctx } = this;
    const width = Math.max(0, Math.round(cellWidthPx ?? this.cellWidth));
    const height = Math.max(0, Math.round(cellHeightPx ?? this.cellHeight));
    const sameGrid = cols === ctx.cols && rows === ctx.rows;
    if (sameGrid && width === this.cellWidth && height === this.cellHeight) return;
    ctx.cols = cols;
    ctx.rows = rows;
    this.cellWidth = width;
    this.cellHeight = height;
    ctx.call('vtw_resize', rows, cols, width * cols, height * rows, this.pull ? 1 : 0);
    if (!sameGrid) this.screen.resized();
    this.changed();
  }

  setCellPixelSize(cellWidthPx: number, cellHeightPx: number): void {
    this.resize(this.cols, this.rows, cellWidthPx, cellHeightPx);
  }

  setDefaultCursor(style: RenderStateCursor['style'], blink: boolean): void {
    this.ctx.call('vtw_cursor', CURSOR_SHAPES[style], blink ? 1 : 0);
    this.ctx.generation++;
  }

  setColors(colors: ConfigColors): void {
    const fg = (colors.fgColor ?? FALLBACK_FOREGROUND) & 0xffffff;
    const bg = (colors.bgColor ?? FALLBACK_BACKGROUND) & 0xffffff;
    const all = ANSI.map((color, i) => colors.palette?.[i] ?? color);
    all.push(fg, bg, colors.cursorColor ?? fg);
    const bytes = all.flatMap((color) => [(color >> 16) & 0xff, (color >> 8) & 0xff, color & 0xff]);
    this.ctx.callWith('vtw_palette', Uint8Array.from(bytes));
    this.screen.setConfigured(fg, bg);
    this.ctx.generation++;
  }

  setColorScheme(scheme: GhosttyTerminalConfig['colorScheme']): void {
    this.effects.reportScheme = scheme !== undefined;
    if (scheme) this.ctx.call('vtw_scheme', scheme === 'light' ? 1 : 0);
    this.effects.drain();
  }

  /** The view is the renderer's: every row is read by its number, so there is nothing to move. */
  setViewportOffset(): void {}

  free(): void {
    this.screen.free();
    this.ctx.free();
  }

  // Render state

  update(): DirtyState {
    return this.screen.update();
  }
  getCursor(): RenderStateCursor {
    return this.screen.getCursor();
  }
  getColorOverrides(): ColorOverrides {
    return this.screen.getColorOverrides();
  }
  isRowDirty(y: number): boolean {
    return this.screen.isRowDirty(y);
  }
  markClean(): void {
    this.screen.markClean();
  }
  getViewport(): GhosttyCell[] {
    return this.screen.getViewport();
  }
  getLine(y: number): GhosttyCell[] | null {
    if (y < 0 || y >= this.rows) return null;
    return copyRow(this.screen.rowAt(this.screen.scrollback + y), this.cols);
  }
  needsFullRedraw(): boolean {
    return this.update() === DirtyState.FULL;
  }
  clearDirty(): void {
    this.markClean();
  }
  getDimensions(): { cols: number; rows: number } {
    return { cols: this.cols, rows: this.rows };
  }

  // Modes, prompts and rows that are followed

  isAlternateScreen(): boolean {
    return this.screen.alternate;
  }
  hasMouseTracking(): boolean {
    return this.screen.mouseTracking;
  }
  getMode(mode: number, isAnsi = false): boolean {
    return this.ctx.call('vtw_mode', mode, isAnsi ? 1 : 0) === 1;
  }
  setMode(mode: number, on: boolean): void {
    this.ctx.call('vtw_set_mode', mode, on ? 1 : 0);
    this.changed();
  }
  cursorAtPrompt(): boolean {
    return this.marks.cursorAtPrompt();
  }
  promptJumpRow(top: number, delta: number): number {
    return this.marks.promptJumpRow(top, delta);
  }

  pinViewport(row: number): void {
    if (this.pinned !== null) this.untrackRow(this.pinned);
    this.pinned = this.trackRow(row);
  }
  /** The pinned row now; the oldest one if it has gone. */
  unpinViewport(): number {
    const row = this.pinned === null ? null : this.untrackRow(this.pinned);
    this.pinned = null;
    return Math.min(row ?? 0, this.screen.scrollback);
  }
  trackRow(row: number): number {
    this.tracked.set(this.nextTracked, this.ctx.rowId(row));
    return this.nextTracked++;
  }
  untrackRow(ref: number): number | null {
    const id = this.tracked.get(ref);
    this.tracked.delete(ref);
    const row = id ? this.ctx.call('vtw_find_row', id) : NONE;
    return row === NONE ? null : row;
  }

  // Scrollback, graphemes, hyperlinks

  getScrollbackLength(): number {
    return this.screen.scrollback;
  }
  getScrollbackLine(offset: number): GhosttyCell[] | null {
    if (offset < 0 || offset >= this.screen.scrollback) return null;
    return this.screen.rowAt(offset).cells.slice();
  }
  /** Whether a row of the screen continues the one above it. */
  isRowWrapped(row: number): boolean {
    const above = this.screen.scrollback + row - 1;
    return row >= 0 && row < this.rows && above >= 0 && this.ctx.call('vtw_wrapped', above) === 1;
  }
  getHyperlinkUri(row: number, col: number): string | null {
    return row < 0 || row >= this.rows ? null : this.linkAt(this.screen.scrollback + row, col);
  }
  getScrollbackHyperlinkUri(offset: number, col: number): string | null {
    return offset < 0 || offset >= this.screen.scrollback ? null : this.linkAt(offset, col);
  }
  private linkAt(row: number, col: number): string | null {
    if (col < 0 || col >= this.cols) return null;
    return this.ctx.takeText(this.ctx.call('vtw_link', row, col)) || null;
  }
  getGraphemeString(row: number, col: number): string {
    return row < 0 || row >= this.rows ? ' ' : this.graphemeAt(this.screen.scrollback + row, col);
  }
  getScrollbackGraphemeString(offset: number, col: number): string {
    return offset < 0 || offset >= this.screen.scrollback ? ' ' : this.graphemeAt(offset, col);
  }
  private graphemeAt(row: number, col: number): string {
    return col < 0 || col >= this.cols ? ' ' : graphemeOf(this.screen.rowAt(row), col);
  }

  // Kitty graphics placeholders

  get contentVersion(): number {
    return this.ctx.generation;
  }
  placeholderCells(row: number): readonly PlaceholderCell[] | null {
    if (row < 0 || row >= this.screen.scrollback + this.rows) return null;
    return this.screen.rowAt(row).placeholders;
  }

  // Selection

  selectWord(cell: ScreenCell): ScreenRange | null {
    return this.selection.selectWord(cell);
  }
  selectLine(cell: ScreenCell): ScreenRange | null {
    return this.selection.selectLine(cell);
  }
  selectOutput(cell: ScreenCell): ScreenRange | null {
    return this.selection.selectOutput(cell);
  }
  selectionText(start: ScreenCell, end: ScreenCell): string {
    return this.selection.selectionText(start, end);
  }

  // Search

  setSearch(needle: string): void {
    this.search.setSearch(needle);
  }
  searchStep(budgetMs: number): boolean {
    return this.search.searchStep(budgetMs);
  }
  searchSelect(direction: 'next' | 'previous'): boolean {
    return this.search.searchSelect(direction);
  }
  searchState(): SearchState {
    return this.search.searchState();
  }
  searchSelectedMatch(): ScreenRange | null {
    return this.search.searchSelectedMatch();
  }
  searchMatches(): Int32Array {
    return this.search.searchMatches();
  }

  // Mouse, focus and paste

  setMouseGeometry(geometry: MouseGeometry): void {
    this.mouse.setMouseGeometry(geometry);
  }
  encodeMouse(input: MouseInput): Uint8Array {
    const modes = this.ctx.call('vtw_mouse');
    const protocol = { tracking: modes >>> 16, format: modes & 0xffff } as MouseProtocol;
    return this.mouse.encodeMouse(input, protocol, this.cols, this.rows);
  }
  encodeFocus(focused: boolean): Uint8Array {
    return new TextEncoder().encode(focused ? '\x1b[I' : '\x1b[O');
  }
  paste(text: string): void {
    this.effects.reply(
      this.ctx.take(this.ctx.callWith('vtw_paste', new TextEncoder().encode(text))),
    );
  }

  // Replies and effects

  hasResponse(): boolean {
    return this.effects.hasResponse();
  }
  readResponse(): string | null {
    return this.effects.readResponse();
  }
  readEffects(): TerminalEffects {
    return this.effects.readEffects();
  }
}
