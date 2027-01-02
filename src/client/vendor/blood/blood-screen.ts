// webtty (ADR 079), not from upstream.
// The Blood engine's render state (object): a JS copy of the active screen, brought up to
// date once per change, and the scrollback rows read so far. Rows are screen rows: 0 is the
// oldest in the scrollback.

import {
  DirtyState,
  KITTY_PLACEHOLDER,
  type PlaceholderCell,
  type RenderStateCursor,
} from '../engine/cell-types';
import type { ColorOverrides } from '../engine/engine-types';
import { RowRef, setRgb } from '../engine/row-ref';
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

  private view: RowRef[] = [];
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
    this.view = Array.from({ length: rows }, () => new RowRef(cols));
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

  clearDirty(): void {
    this.dirtyRows.clear();
    this.dirty = DirtyState.NONE;
  }

  /**
   * A screen row, null outside the scrollback and the screen; one of the scrollback is
   * decoded on its first read after a change.
   */
  rowAt(row: number): RowRef | null {
    const y = row - this.scrollback;
    if (y >= 0) return this.view[y] ?? null;
    if (row < 0) return null;
    if (this.historyGen !== this.ctx.generation || this.history.size > HISTORY_ROWS) {
      this.history.clear();
      this.historyGen = this.ctx.generation;
    }
    let ref = this.history.get(row);
    if (!ref) {
      ref = new RowRef(this.ctx.cols);
      this.decode(row, ref);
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
      this.decode(info[INFO.scrollback] + y, this.view[y]);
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

  /** Reads a screen row into `ref`. */
  private decode(row: number, ref: RowRef): void {
    const { ctx, info, rowBuf } = this;
    const fg0 = info[INFO.foreground];
    const bg0 = info[INFO.background];
    const holds = ctx.call('vtw_row', row, fg0, bg0, rowBuf.ptr, rowBuf.size);
    ref.graphemes = ref.placeholders = null;
    if (holds === NONE) return;
    const words = rowBuf.words();
    for (let x = 0, i = 0; x < ctx.cols; x++, i += 4) {
      const cell = ref.cells[x];
      const style = words[i + 3];
      cell.codepoint = words[i] & 0xffffff;
      cell.grapheme_len = words[i] >>> 24;
      setRgb(cell, words[i + 1], words[i + 2]);
      cell.flags = style & 0xff;
      cell.width = (style >>> 8) & 0xff;
      cell.hyperlink_id = style >>> 16;
    }
    if (holds & ROW_GRAPHEMES) ref.graphemes = this.readGraphemes(row, ref);
    if (holds & ROW_PLACEHOLDERS) ref.placeholders = this.readPlaceholders(row, ref);
  }

  private readGraphemes(row: number, { cells }: RowRef): RowRef['graphemes'] {
    const { ctx } = this;
    const graphemes = new Map<number, string>();
    const texts = ctx.takeText(ctx.call('vtw_graphemes', row)).split('\0');
    for (let x = 0, i = 0; x < ctx.cols; x++) {
      if (cells[x].grapheme_len > 0) graphemes.set(x, texts[i++]);
    }
    return graphemes;
  }

  private readPlaceholders(row: number, { graphemes }: RowRef): PlaceholderCell[] {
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
