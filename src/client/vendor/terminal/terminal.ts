// Derived from coder/ghostty-web lib/terminal.ts (MIT, see LICENSE and PROVENANCE.md in terminal/).
// Terminal (facade): the xterm.js-compatible terminal over an engine (`TerminalEngine`).
// It holds the options and the emitters, builds the DOM, the engine, the renderer, input,
// selection and links on its container, composes them with the controllers in core/, and
// dispose() releases all of it (ADR 061, ADR 065). webtty creates it with
// `new Terminal(container, { engine: await Blood.load(url), ... })`.

import {
  anchorTextarea,
  createInputTextarea,
  createTerminalCanvas,
  focusTextareaOnPress,
  prepareContainer,
  sizeCanvasElement,
} from './core/dom-setup';
import { rendererOptions, toEngineConfig, unfilledBackground } from './core/option-mapping';
import type { TerminalContext } from './core/terminal-context';
import { TerminalControllers } from './core/terminal-controllers';
import { TerminalEmitters } from './core/terminal-emitters';
import { cellDevicePixels, cursorCellOffset } from './core/terminal-geometry';
import type { DesktopNotification, EngineTerminal, SearchState } from '../engine/engine-types';
import type { Pace } from './glide';
import { InputHandler } from './input-handler';
import type {
  IEvent,
  ITerminalAddon,
  ITerminalCore,
  ITerminalOptions,
  ITheme,
} from './interfaces';
import { DisposableStore, toDisposable } from './lifecycle/disposable-store';
import { LinkDetector } from './link-detector';
import { CanvasRenderer } from './renderer';
import { SelectionManager } from './selection-manager';

// The facade's former contents, re-exported so deep imports keep working (ADR 061)
export {
  cursorCellOffset,
  deviceCellPixels,
  mouseCursorFor,
  mouseSurface,
} from './core/terminal-geometry';
export { mouseReportText } from './input/mouse-report';

/** The xterm.js-compatible terminal: webtty's one terminal per page. */
export class Terminal implements ITerminalCore, TerminalContext {
  public cols: number;
  public rows: number;
  /** The options as they are now: `setTheme` and `setFontSize` replace them. */
  public options: Readonly<ITerminalOptions>;

  /** The container the terminal is in. */
  public readonly element: HTMLElement;
  /** It takes the mouse and its place in the layout; the renderer draws on one of its own. */
  public readonly canvas: HTMLCanvasElement;
  /** The hidden textarea keyboard input goes to. */
  public readonly textarea: HTMLTextAreaElement;
  /** The engine, public for webtty's features. `reset()` replaces it: read it each time. */
  public wasmTerm: EngineTerminal;
  /** The renderer, public for FitAddon and webtty's features. */
  public readonly renderer: CanvasRenderer;

  private readonly selection: SelectionManager;
  private readonly links: LinkDetector;
  /** All there is to release, newest first: the listeners before the DOM, the engine after it. */
  private readonly disposables = new DisposableStore();
  // The title last reported through onTitleChange
  private currentTitle = '';
  private beforeRender?: (now: number) => void;

  private readonly emit = this.disposables.add(new TerminalEmitters());
  // Public event accessors (xterm.js compatibility)
  public readonly onData: IEvent<string> = this.emit.data.event;
  public readonly onResize: IEvent<{ cols: number; rows: number }> = this.emit.resize.event;
  public readonly onBell: IEvent<void> = this.emit.bell.event;
  public readonly onTitleChange: IEvent<string> = this.emit.titleChange.event;
  public readonly onScroll: IEvent<number> = this.emit.scroll.event;
  /**
   * A right-click asks to paste the clipboard (`rightClickBehavior: "paste"`). The
   * embedder reads the clipboard, as for Ctrl+V. (webtty, ADR 051)
   */
  public readonly onPasteRequest: IEvent<void> = this.emit.pasteRequest.event;
  /**
   * The program wrote the clipboard (OSC 52, OSC 1337 Copy, OSC 5522), with the text to
   * write, `''` to clear it. Fires only while the `clipboardWrite` option is on; the
   * embedder writes the browser clipboard. (webtty, ADR 052)
   */
  public readonly onClipboardWrite: IEvent<string> = this.emit.clipboardWrite.event;
  /**
   * The program asked for a desktop notification (OSC 9, OSC 777 `notify`), with its
   * title (`''` for none) and body as plain text. Fires only while the
   * `desktopNotifications` option is on; the embedder shows it. (webtty, ADR 056)
   */
  public readonly onDesktopNotification: IEvent<DesktopNotification> =
    this.emit.desktopNotification.event;
  /** The match count or the selected match changed (webtty, ADR 055) */
  public readonly onFindChange: IEvent<SearchState> = this.emit.findChange.event;
  /** A synchronized update was painted as it ended, between frames (webtty, ADR 067) */
  public readonly onUpdatePainted: IEvent<void> = this.emit.updatePainted.event;

  // Focus, find, writes, the render loop, the view, the scrollbar, the mouse and the wheel
  private readonly core = new TerminalControllers(this, {
    emit: this.emit,
    selection: () => this.selection,
    links: () => this.links,
    beforeRender: (now) => this.beforeRender?.(now),
    setTitle: (title) => this.setTitle(title),
    render: (force, opacity) => this.renderFrame(force, opacity),
    anchorTextarea: () => this.anchorTextarea(),
    cellPixelSize: () => this.cellPixelSize(),
  });

  /**
   * Opens the terminal in `container`: builds its parts, adds the listeners in their fixed
   * order, renders the first frame and starts the render loop. One that fails half way
   * releases what it made.
   */
  constructor(container: HTMLElement, options: ITerminalOptions) {
    this.element = container;
    this.options = options;
    this.cols = options.cols;
    this.rows = options.rows;
    const { disposables } = this;
    try {
      this.wasmTerm = this.createEngine();
      disposables.add(toDisposable(() => this.wasmTerm.free()));
      disposables.add(prepareContainer(container));
      this.canvas = createTerminalCanvas(document);
      this.textarea = createInputTextarea(document);
      for (const node of [this.canvas, this.textarea]) {
        container.appendChild(node);
        disposables.add(toDisposable(() => node.remove()));
      }
      disposables.add(toDisposable(() => this.core.detach()));
      // Focus is followed, and kept on the textarea, by the focus tracker (webtty, ADR 053)
      this.core.focus.attach(container);
      disposables.add(focusTextareaOnPress(this.canvas, this.textarea));
      this.renderer = disposables.add(new CanvasRenderer(this.canvas, rendererOptions(options)));
      // Sized with the renderer's resize, for its device-pixel scaling
      this.renderer.resize(this.cols, this.rows);
      // Cell pixels for Ghostty's size reports, before the first write, so a reply never
      // says 0 px. Mode 2048 cannot be on yet, so there is no reply to drain. (webtty, ADR 042)
      const px = this.cellPixelSize();
      this.wasmTerm.setCellPixelSize(px.width, px.height);
      disposables.add(this.createInput());
      this.selection = disposables.add(
        new SelectionManager(this),
      );
      this.renderer.setSelectionManager(this.selection);
      this.links = new LinkDetector(() => this.wasmTerm);
      this.core.attach(container, document);
      this.renderFrame(true);
      this.core.renderLoop.start();
      this.focus();
    } catch (error) {
      disposables.dispose();
      throw error;
    }
  }

  private createEngine(): EngineTerminal {
    return this.options.engine.createTerminal(this.cols, this.rows, toEngineConfig(this.options));
  }

  private createInput(): InputHandler {
    return new InputHandler({
      engine: this.options.engine,
      container: this.element,
      onData: (data, mouseReport) => this.core.input(data, mouseReport),
      // Application cursor mode and the like, read from the engine as each key arrives
      getMode: (mode) => this.wasmTerm.getMode(mode, false),
      // Cmd+C copies the selection; true when there was one
      onCopy: () => this.copySelection(),
      inputElement: this.textarea,
      // Reports are encoded by the engine (webtty, ADR 049)
      mouseConfig: {
        hasMouseTracking: () => this.wasmTerm.hasMouseTracking(),
        encode: (event) => this.core.mouse.encode(event),
      },
    });
  }

  /** Whether painting at `now` waits for the app's synchronized update (mode 2026, ADR 067). */
  renderHeld(now: number): boolean {
    return this.core.sync.held(now);
  }

  /**
   * Lines scrolled back from the bottom of the scrollback (0 = at the bottom); fractional
   * while smooth scrolling. Setting it moves the view without firing onScroll.
   */
  get viewportY(): number {
    return this.core.viewport.y;
  }

  set viewportY(y: number) {
    this.core.viewport.y = y;
  }

  /**
   * Changes the theme and the scheme it is for; the next frame paints it. A program told of
   * a new scheme may ask for the colours at once, so the engine gets the theme before the
   * scheme. (webtty, ADR 078)
   */
  setTheme(theme: ITheme, colorScheme: ITerminalOptions['colorScheme']): void {
    this.options = { ...this.options, theme, colorScheme };
    this.renderer.appColors.setTheme(theme, unfilledBackground(this.options));
    this.wasmTerm.setColors(toEngineConfig(this.options));
    this.wasmTerm.setColorScheme(colorScheme);
    this.core.writes.drainReplies();
  }

  /**
   * Changes the font size. The selection's pixels are stale, so it is cleared; the canvas
   * takes the new cell size and every row is drawn again at once.
   */
  setFontSize(fontSize: number): void {
    if (fontSize === this.options.fontSize) return;
    this.options = { ...this.options, fontSize };
    this.renderer.setFontSize(fontSize);
    this.clearSelection();
    this.renderer.resize(this.cols, this.rows);
    sizeCanvasElement(this.canvas, this.renderer.getMetrics(), this.cols, this.rows);
    // The scrollbar at its current opacity: a frame that drops it repaints every row
    // (webtty, ADR 043)
    this.renderFrame(true);
  }

  /**
   * Pastes text as Ghostty does: bracketed while the app has
   * mode 2004 on, unsafe control bytes replaced with spaces, and newlines sent as CR
   * without 2004. The bytes go out through onData. (webtty: upstream bracketed the text
   * as it was, and only with 2004 on; ADR 049)
   */
  paste(text: string): void {
    // Ghostty always scrolls to the bottom on a paste (webtty, ADR 055)
    this.scrollToBottom();
    this.wasmTerm.paste(text);
    this.core.writes.drainReplies();
  }

  /**
   * Finds `needle` in the scrollback and on screen with the engine's search, as
   * Ghostty's `search` action does: every match is highlighted, none selected. The
   * search runs in the render loop, a few milliseconds a frame. `''` ends it.
   * (webtty, ADR 055)
   */
  find(needle: string): void {
    this.core.finder.find(needle);
  }

  /** Ends the search and clears its highlights (Ghostty's `end_search`). */
  endFind(): void {
    this.find('');
  }

  /** Whether a search is open. */
  get finding(): boolean {
    return this.core.finder.finding;
  }

  /**
   * Selects the next match, toward older output (Ghostty's `navigate_search:next`), and
   * scrolls to it if none of its rows is in view. False with no search open.
   */
  findNext(): boolean {
    return this.core.finder.select('next');
  }

  /** Selects the previous match, toward newer output. False with no search open. */
  findPrevious(): boolean {
    return this.core.finder.select('previous');
  }

  /**
   * Ghostty's `jump_to_prompt`: moves the view by `delta` OSC 133 prompts (negative is
   * up), a prompt landing as the top row; nothing without marks or past the last one.
   * (webtty, ADR 057)
   */
  jumpToPrompt(delta: number): void {
    this.core.viewport.jumpToPrompt(delta, this.wasmTerm);
  }

  /**
   * Ghostty's `clear_screen` (Cmd+K): clears the selection and the scrollback, then at a
   * shell prompt the screen, sending FF so the shell redraws its prompt, and elsewhere the
   * rows above the cursor, whose row becomes the top one. Returns false, doing nothing, on
   * the alternate screen, where the key is the app's. The erasing is written to the
   * terminal, not the PTY, and so waits for output cut off inside a sequence to finish
   * it. (webtty, ADR 054)
   */
  clearScreen(): boolean {
    if (this.wasmTerm.isAlternateScreen()) return false;
    this.clearSelection();
    this.core.writes.clearAtGround();
    return true;
  }

  /** Sends bytes to the app, as onData. */
  send(data: string): void {
    this.emit.data.fire(data);
  }

  /** Writes output to the terminal; `callback` runs on the next frame, after its render. */
  write(data: string | Uint8Array, callback?: () => void): void {
    this.core.writes.write(data, callback);
  }

  /** Runs `writes`, with engine resizes between, as one write that keeps the view (webtty, ADR 077). */
  keepView(writes: () => void): void {
    this.core.writes.keepView(writes);
  }

  /** Resizes the grid, the engine and the canvas, fires onResize and renders every row. */
  resize(cols: number, rows: number): void {
    if (cols === this.cols && rows === this.rows) return;
    // The loop stops while the engine reallocates its buffers, which detaches the typed
    // array views a frame reads, and starts again after. A flag cleared by an animation
    // frame would stall in background tabs, where frames are throttled.
    this.core.renderLoop.cancel();
    try {
      this.cols = cols;
      this.rows = rows;
      // The device-pixel cell size goes in the same call, so a change of grid and pixels
      // is one size report. (webtty, ADR 042)
      const px = this.cellPixelSize();
      this.wasmTerm.resize(cols, rows, px.width, px.height);
      this.renderer.resize(cols, rows);
      sizeCanvasElement(this.canvas, this.renderer.getMetrics(), cols, rows);
      this.emit.resize.fire({ cols, rows });
      // A mode 2048 size report from the resize, sent after the PTY resize message
      // (webtty, ADR 042)
      this.core.writes.drainReplies();
      // Every row, the scrollbar at its current opacity (webtty, ADR 043)
      this.renderFrame(true);
    } catch (e) {
      console.error('Terminal resize failed:', e);
    }
    this.core.renderLoop.start();
  }

  /**
   * Sends the current device-pixel cell size to the engine for its size reports.
   * Called at the end of every fit: if the grid changed, resize() has already sent
   * it and this does nothing; if only the pixels changed (font zoom or load, DPR),
   * Ghostty makes one size update. (webtty, ADR 042)
   */
  syncCellPixelSize(): void {
    const px = this.cellPixelSize();
    this.wasmTerm.setCellPixelSize(px.width, px.height);
    this.core.writes.drainReplies();
  }

  /** The renderer's cell in whole device pixels. (webtty) */
  private cellPixelSize(): { width: number; height: number } {
    return cellDevicePixels(this.renderer.getMetrics());
  }

  /** Starts over on a new engine: the title, the selection and the controllers' engine state reset. */
  reset(): void {
    this.wasmTerm.free();
    this.wasmTerm = this.createEngine();
    this.selection.engineReplaced();
    this.syncCellPixelSize();
    this.renderer.clear();
    this.currentTitle = '';
    this.core.engineReplaced();
  }

  /**
   * Focuses the terminal for keyboard and wheel input, now and once more after the DOM
   * settles, which some browsers need for the focus to stick.
   */
  focus(): void {
    this.core.focus.focusContainer();
  }

  /** Activates an addon; dispose() disposes it. */
  loadAddon(addon: ITerminalAddon): void {
    addon.activate(this);
    this.disposables.add(addon);
  }

  /** The selected text, or '' with none. */
  public getSelection(): string {
    return this.selection.getSelection();
  }

  /** Clears the selection. */
  public clearSelection(): void {
    this.selection.clearSelection();
  }

  /** Copies the selection to the clipboard; true when there was text to copy. */
  public copySelection(): boolean {
    return this.selection.copySelection();
  }

  /** viewportY, as a method (xterm.js compatibility). */
  public getViewportY(): number {
    return this.viewportY;
  }

  /** Sets the embedder's wheel handler; when it returns true, the terminal does nothing. */
  public attachCustomWheelEventHandler(
    customWheelEventHandler?: (event: WheelEvent) => boolean,
  ): void {
    this.core.wheel.setCustomHandler(customWheelEventHandler);
  }

  /**
   * Sets how to pace the scroll ticks of a wheel event sent to the app (mouse
   * tracking, or arrow keys on the alternate screen); without it they go at once.
   * Called once for each such event. (webtty, ADR 045)
   */
  public attachWheelPace(pace?: (event: WheelEvent) => Pace): void {
    this.core.wheel.setPace(pace);
  }

  /**
   * Runs `callback` in every frame of the render loop, just before it renders, so
   * an animation that moves the viewport shows in the same frame. (webtty, ADR 045)
   */
  public attachBeforeRender(callback?: (now: number) => void): void {
    this.beforeRender = callback;
  }

  /** Scrolls the view by `amount` lines: positive is down, negative up into history. */
  public scrollLines(amount: number): void {
    this.core.viewport.scrollLines(amount);
  }

  /** Scrolls the view to the bottom, the current output. */
  public scrollToBottom(): void {
    this.core.viewport.scrollToBottom();
  }

  /** Scrolls the view to `line` lines back from the bottom (the scrollback length is the top). */
  public scrollToLine(line: number): void {
    this.core.viewport.scrollToLine(line);
  }

  /** Releases everything the terminal made and added. Calling it again does nothing. */
  dispose(): void {
    this.disposables.dispose();
  }

  /**
   * Sends the current focus if mode 1004 is on, for a new connection to the app: reports
   * sent while there was none were dropped. (webtty, ADR 053)
   */
  resyncFocus(): void {
    this.core.focus.resync();
  }

  /**
   * The cursor cell's top-left corner in CSS pixels relative to the container's
   * padding box. (webtty)
   */
  getCursorCellOffset(): { left: number; top: number } {
    return cursorCellOffset(
      this.wasmTerm.getCursor(),
      this.viewportY,
      { cols: this.cols, rows: this.rows },
      this.renderer.getMetrics(),
      { left: this.canvas.offsetLeft, top: this.canvas.offsetTop },
    );
  }

  /** Keeps the input textarea on the cursor cell, for the IME and dictation (webtty). */
  private anchorTextarea(): void {
    anchorTextarea(this.textarea, this.getCursorCellOffset(), this.renderer.getMetrics().height);
  }

  /** The number of scrollback lines. */
  public getScrollbackLength(): number {
    return this.wasmTerm.getScrollbackLength();
  }

  /**
   * Renders the current view now, with the scrollbar at `opacity` (its current
   * one by default); `force` repaints every row.
   */
  private renderFrame(force: boolean, opacity = this.core.scrollbar.opacity): void {
    this.renderer.render(this.wasmTerm, force, this.viewportY, opacity);
  }

  /** Fires onTitleChange when the title differs from the current one. */
  private setTitle(title: string): void {
    if (title === this.currentTitle) return;
    this.currentTitle = title;
    this.emit.titleChange.fire(title);
  }

  /** Whether a mode is on: `isAnsi` for an ANSI mode, else DEC private (2004: bracketed paste). */
  public getMode(mode: number, isAnsi: boolean = false): boolean {
    return this.wasmTerm.getMode(mode, isAnsi);
  }

  /** Whether the app tracks the mouse. */
  public hasMouseTracking(): boolean {
    return this.wasmTerm.hasMouseTracking();
  }
}
