// Derived from coder/ghostty-web lib/input-handler.ts (MIT, see LICENSE and PROVENANCE.md in terminal/).
// Keyboard, IME and mouse input (facade): `InputHandler` owns the listeners on the
// container, the input element and the document, and hands each event to the key encoding,
// the text input or the mouse reporter in input/ (ADR 047, ADR 049, ADR 061);
// dispose() removes every listener (ADR 065).
import type { TerminalEngine } from '../engine/engine-types';
import { browserClock, type Clock } from './core/clock';
import { isPrintableKey, plainKeySequence } from './input/key-encoding';
import { type MouseTrackingConfig, MouseReporter } from './input/mouse-report';
import { beforeInputText, removeCompositionText, SentText } from './input/text-input';
import { DisposableStore, listen } from './lifecycle/disposable-store';

/** What the terminal sends input through; mouseReport is true for a mouse report (webtty, ADR 051). */
export type InputSink = (data: string, mouseReport?: boolean) => void;

/** What an InputHandler is built from. */
export interface InputHandlerOptions {
  /** Encodes the keys. */
  engine: Pick<TerminalEngine, 'encodeKey'>;
  /** The element the keyboard, composition and press listeners go on. */
  container: HTMLElement;
  /** Receives terminal data (escape sequences to send to the PTY). */
  onData: InputSink;
  /** Reads a terminal mode; mode 1 (DECCKM) picks the cursor key sequences. */
  getMode: (mode: number) => boolean;
  /** Copies the selection for Cmd+C; true when there was one. */
  onCopy: () => boolean;
  /** The element whose beforeinput events carry IME and mobile text (the textarea). */
  inputElement: HTMLElement;
  /** How mouse tracking is read and reports encoded. */
  mouseConfig: MouseTrackingConfig;
  /** The clock the echoes are told by; the page's by default. */
  clock?: Pick<Clock, 'now'>;
}

/**
 * Attaches keyboard, IME and mouse listeners to a container and converts their events
 * to terminal input data.
 */
export class InputHandler {
  private readonly engine: Pick<TerminalEngine, 'encodeKey'>;
  private readonly mouse: MouseReporter;
  // What each path last sent: a browser may report the same text on a second one
  private readonly keyText: SentText;
  private readonly composedText: SentText;
  private readonly insertedText: SentText;
  private readonly listeners = new DisposableStore();
  private isComposing = false;

  constructor(private readonly options: InputHandlerOptions) {
    const { now } = options.clock ?? browserClock;
    this.engine = options.engine;
    this.keyText = new SentText(now);
    this.composedText = new SentText(now);
    this.insertedText = new SentText(now);
    this.mouse = new MouseReporter(options.container, options.mouseConfig, options.onData);
    this.attach(options);
  }

  /** Adds the listeners, in upstream's order. */
  private attach({ container, inputElement }: InputHandlerOptions): void {
    // No default focus outline on the container, which makeContainerEditable made focusable
    container.style.outline = 'none';
    // Move and release are heard on the document, so a drag keeps reporting past the
    // terminal's edge (webtty, ADR 049)
    const doc = container.ownerDocument;
    const store = this.listeners;
    store.add(listen(container, 'keydown', (e) => this.handleKeyDown(e)));
    // Paste is not handled here: webtty's capture listener on the container takes every
    // paste event first and sends it (ADR 037), and a cancelled paste fires no
    // insertFromPaste beforeinput. (webtty)
    store.add(listen(inputElement, 'beforeinput', (e) => this.handleBeforeInput(e)));
    store.add(listen(container, 'compositionstart', () => this.handleCompositionStart()));
    // No compositionupdate listener: the browser's IME shows the text being composed, and
    // upstream's listened and did nothing (webtty, ADR 065)
    store.add(listen(container, 'compositionend', (e) => this.handleCompositionEnd(e)));
    store.add(listen(container, 'mousedown', (e) => this.mouse.down(e)));
    store.add(listen(doc, 'mouseup', (e) => this.mouse.up(e)));
    store.add(listen(doc, 'mousemove', (e) => this.mouse.move(e)));
    // Wheel input is the terminal's alone (the WheelController, paced). A listener here
    // also fired for a wheel over the padding, where the container itself is the target,
    // and sent that tick a second time, unpaced. (webtty)
  }

  /** Sends text typed or encoded from a keydown, and remembers it to know its echo. */
  private sendKey(data: string): void {
    this.options.onData(data);
    this.keyText.record(data);
  }

  private handleKeyDown(event: KeyboardEvent): void {
    // Ignore keydown events during composition
    // Note: Some browsers send keyCode 229 for all keys during composition
    if (this.isComposing || event.isComposing || event.keyCode === 229) return;

    // Ctrl+V and Cmd+V are not prevented, so the browser's paste event fires
    if ((event.ctrlKey || event.metaKey) && event.code === 'KeyV') return;

    // Cmd+C copies the selection (on Mac it should copy, not send an interrupt; Ctrl+C
    // sends 0x03 on every platform). With no selection it falls through to the browser,
    // which may have other text selected.
    if (event.metaKey && event.code === 'KeyC') {
      if (this.options.onCopy()) event.preventDefault();
      return;
    }

    // Printable characters without modifiers are sent as they are: a-z, A-Z (with
    // shift), 0-9, punctuation
    if (isPrintableKey(event)) {
      event.preventDefault();
      this.sendKey(event.key);
      return;
    }

    // The few keys the encoder does not send as xterm does; every other key, navigation
    // and function keys included, is encoded below, which follows the cursor key mode
    // and the modifiers (webtty)
    const plain = plainKeySequence(event);
    if (plain !== null) {
      event.preventDefault();
      this.sendKey(plain);
      return;
    }

    try {
      const data = this.engine.encodeKey(event, this.options.getMode(1));
      // A key the engine does not know stays the browser's
      if (data === null) return;
      event.preventDefault();
      event.stopPropagation();
      if (data.length > 0) this.sendKey(data);
    } catch (error) {
      // Encoding failed - log but don't crash
      console.warn('Failed to encode key:', event.code, error);
    }
  }

  /** Mobile keyboards and IMEs: text, line breaks and deletes not seen as a keydown. */
  private handleBeforeInput(event: InputEvent): void {
    if (this.isComposing || event.isComposing) return;
    const data = event.data ?? '';
    const output = beforeInputText(event.inputType, data);
    if (!output) return;

    event.preventDefault();
    event.stopPropagation();
    // The same text a keydown or a composition just sent; a keydown is matched against the
    // next beforeinput only, a composition until something repeats it
    const typed = this.keyText.isRepeatedBy(output);
    this.keyText.forget();
    if (typed || this.composedText.isRepeatedBy(data)) return;

    this.options.onData(output);
    if (data) this.insertedText.record(data);
  }

  private handleCompositionStart(): void {
    this.isComposing = true;
  }

  private handleCompositionEnd(event: CompositionEvent): void {
    this.isComposing = false;
    const data = event.data;
    if (data && !this.insertedText.isRepeatedBy(data)) {
      this.options.onData(data);
      this.composedText.record(data);
    }
    removeCompositionText(this.options.container);
  }

  /** Removes every listener; a second call does nothing. */
  dispose(): void {
    this.listeners.dispose();
  }
}
