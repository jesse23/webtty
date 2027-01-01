// webtty (ADR 079), not from upstream.
// The Blood engine's render state (object): a JS copy of the active screen, brought up to
// date once per change, and the scrollback rows read so far. Rows are screen rows: 0 is the
// oldest in the scrollback.

import {
  DirtyState,
  type EngineCell,
  KITTY_PLACEHOLDER,
  type PlaceholderCell,
  type RenderStateCursor,
} from '../engine/cell-types';
import type { ColorOverrides } from '../engine/engine-types';
import { blankCell, blankCells, type RowRef, setRgb } from '../engine/row-ref';
import { BloodBuffer, type BloodContext, NONE } from './blood-context';

/** The words before the dirty flags in what `vtw_info` writes, and their places. */
const INFO_WORDS = 14;
const INFO = {
  cursorX: 0,
  cursorY: 1,
  cursorVisible: 2,
  cursorShape: 3,
  cursorBlink: 4,
  alternate: 5,
  scrollback: 6,
  dirty: 7,
  foreground: 8,
  background: 9,
  cursorColor: 10,
  evicted: 11,
  mouseTracking: 12,
} as const;
const CURSOR_SHAPES = ['block', 'underline', 'bar'] as const;
const CELL_BYTES = 16;
/** `vtw_row`'s answer: what the row holds beside plain cells. */
const ROW_GRAPHEMES = 2;
const ROW_PLACEHOLDERS = 8;
/** Scrollback rows kept decoded before the copy is started again. */
const HISTORY_ROWS = 2000;

/** The active screen and the scrollback as the renderer reads them. */
export class BloodScreen {
  private readonly ctx: BloodContext;
  private readonly infoBuf: BloodBuffer;
  private readonly rowBuf: BloodBuffer;
  private readonly info = new Uint32Array(INFO_WORDS);
  private infoGen = 0;

  private readonly view: EngineCell[] = [];
  private viewRows: Pick<RowRef, 'graphemes' | 'placeholders'>[] = [];
  private decodeAll = true;
  private readonly dirtyRows = new Set<number>();
  private dirty: DirtyState = DirtyState.NONE;
  private readonly history = new Map<number, RowRef>();
  private historyGen = 0;

  private configured = { foreground: 0, background: 0 };
  private overrides: ColorOverrides = { foreground: null, background: null, cursor: null };

  constructor(ctx: BloodContext) {
    this.ctx = ctx;
    this.infoBuf = new BloodBuffer(ctx.ex);
    this.rowBuf = new BloodBuffer(ctx.ex);
    this.resized();
  }

  /** Makes room for the context's size; every row is read again. */
  resized(): void {
    const { cols, rows } = this.ctx;
    const total = cols * rows;
    while (this.view.length < total) this.view.push(blankCell());
    this.view.length = total;
    this.viewRows = Array.from({ length: rows }, () => ({ graphemes: null, placeholders: null }));
    this.infoBuf.resize(INFO_WORDS * 4 + rows);
    this.rowBuf.resize(cols * CELL_BYTES);
    this.dirtyRows.clear();
    this.decodeAll = true;
  }

  /** The configured colours, which the overrides are told from. */
  setConfigured(foreground: number, background: number): void {
    this.configured = { foreground, background };
    this.recolored();
  }

  /** A colour of the palette changed: every row is read again. */
  recolored(): void {
    this.decodeAll = true;
  }

  get alternate(): boolean {
    return this.read(INFO.alternate) !== 0;
  }
  get scrollback(): number {
    return this.read(INFO.scrollback);
  }
  get mouseTracking(): boolean {
    return this.read(INFO.mouseTracking) !== 0;
  }
  /** How many rows have left the scrollback at its old end. */
  get evicted(): number {
    return this.read(INFO.evicted);
  }
  /** The cursor's screen row. */
  get cursorRow(): number {
    return this.scrollback + this.read(INFO.cursorY);
  }

  getCursor(): RenderStateCursor {
    const x = this.read(INFO.cursorX);
    const y = this.read(INFO.cursorY);
    return {
      x,
      y,
      viewportX: x,
      viewportY: y,
      visible: this.info[INFO.cursorVisible] !== 0,
      blinking: this.info[INFO.cursorBlink] !== 0,
      style: CURSOR_SHAPES[this.info[INFO.cursorShape]],
    };
  }

  getColorOverrides(): ColorOverrides {
    this.refresh();
    return this.overrides;
  }

  update(): DirtyState {
    this.refresh();
    return this.dirty;
  }

  isRowDirty(y: number): boolean {
    return this.update() === DirtyState.FULL || this.dirtyRows.has(y);
  }

  markClean(): void {
    this.dirtyRows.clear();
    this.dirty = DirtyState.NONE;
  }

  getViewport(): EngineCell[] {
    this.refresh();
    return this.view;
  }

  /** A screen row; one of the scrollback is decoded on its first read after a change. */
  rowAt(row: number): RowRef {
    const y = row - this.scrollback;
    if (y >= 0) return { cells: this.view, base: y * this.ctx.cols, ...this.viewRows[y] };
    if (this.historyGen !== this.ctx.generation || this.history.size > HISTORY_ROWS) {
      this.history.clear();
      this.historyGen = this.ctx.generation;
    }
    let ref = this.history.get(row);
    if (!ref) {
      const cells = blankCells(this.ctx.cols);
      ref = { cells, base: 0, ...this.decode(row, cells, 0) };
      this.history.set(row, ref);
    }
    return ref;
  }

  free(): void {
    this.infoBuf.free();
    this.rowBuf.free();
  }

  private read(word: number): number {
    this.refresh();
    return this.info[word];
  }

  /** Brings the copy of the active screen up to date, once per change of the content. */
  private refresh(): void {
    const { ctx, info } = this;
    if (this.infoGen === ctx.generation) return;
    this.infoGen = ctx.generation;
    const was = [info[INFO.alternate], info[INFO.foreground], info[INFO.background]];
    ctx.call('vtw_info', this.infoBuf.ptr, this.infoBuf.size);
    info.set(this.infoBuf.words().subarray(0, INFO_WORDS));
    const now = [info[INFO.alternate], info[INFO.foreground], info[INFO.background]];
    if (now.some((value, i) => value !== was[i])) this.decodeAll = true;
    this.refreshOverrides();

    const all = this.decodeAll || info[INFO.dirty] === DirtyState.FULL;
    const flags = this.infoBuf.bytes().slice(INFO_WORDS * 4);
    for (let y = 0; y < ctx.rows; y++) {
      if (!all && !flags[y]) continue;
      this.viewRows[y] = this.decode(info[INFO.scrollback] + y, this.view, y * ctx.cols);
      this.dirtyRows.add(y);
    }
    this.dirty = Math.max(this.dirty, all ? DirtyState.FULL : info[INFO.dirty]);
    this.decodeAll = false;
  }

  /** The renderer compares the object, so it is replaced only when a colour changed. */
  private refreshOverrides(): void {
    const { info, configured, overrides } = this;
    const fg = info[INFO.foreground];
    const bg = info[INFO.background];
    const cursor = info[INFO.cursorColor];
    const next: ColorOverrides = {
      foreground: fg === configured.foreground ? null : fg,
      background: bg === configured.background ? null : bg,
      cursor: cursor >>> 31 ? cursor & 0xffffff : null,
    };
    if (
      next.foreground !== overrides.foreground ||
      next.background !== overrides.background ||
      next.cursor !== overrides.cursor
    ) {
      this.overrides = next;
    }
  }

  /** Reads a screen row into `out` from `base`. */
  private decode(
    row: number,
    out: EngineCell[],
    base: number,
  ): Pick<RowRef, 'graphemes' | 'placeholders'> {
    const { ctx, info, rowBuf } = this;
    const fg0 = info[INFO.foreground];
    const bg0 = info[INFO.background];
    const holds = ctx.call('vtw_row', row, fg0, bg0, rowBuf.ptr, rowBuf.size);
    if (holds === NONE) return { graphemes: null, placeholders: null };
    const words = rowBuf.words();
    for (let x = 0, i = 0; x < ctx.cols; x++, i += 4) {
      const cell = out[base + x];
      const style = words[i + 3];
      cell.codepoint = words[i] & 0xffffff;
      cell.grapheme_len = words[i] >>> 24;
      setRgb(cell, words[i + 1], words[i + 2]);
      cell.flags = style & 0xff;
      cell.width = (style >>> 8) & 0xff;
      cell.hyperlink_id = style >>> 16;
    }
    const graphemes = holds & ROW_GRAPHEMES ? this.readGraphemes(row, out, base) : null;
    const placeholders = holds & ROW_PLACEHOLDERS ? this.readPlaceholders(row, graphemes) : null;
    return { graphemes, placeholders };
  }

  private readGraphemes(row: number, cells: EngineCell[], base: number): RowRef['graphemes'] {
    const { ctx } = this;
    const graphemes = new Map<number, string>();
    const texts = ctx.takeText(ctx.call('vtw_graphemes', row)).split('\0');
    for (let x = 0, i = 0; x < ctx.cols; x++) {
      if (cells[base + x].grapheme_len > 0) graphemes.set(x, texts[i++]);
    }
    return graphemes;
  }

  private readPlaceholders(row: number, graphemes: RowRef['graphemes']): PlaceholderCell[] {
    const words = this.ctx.takeWords(this.ctx.call('vtw_placeholders', row));
    const cells: PlaceholderCell[] = [];
    for (let i = 0; i < words.length; i += 3) {
      const col = words[i];
      const text = graphemes?.get(col) ?? String.fromCodePoint(KITTY_PLACEHOLDER);
      cells.push({ col, fg: words[i + 1], underline: words[i + 2], text });
    }
    return cells;
  }
}
