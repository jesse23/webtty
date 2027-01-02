// Derived from coder/ghostty-web lib/input-handler.ts (MIT, see LICENSE and PROVENANCE.md in terminal/).
// Keyboard, IME and mouse input (facade): `InputHandler` owns the listeners on the
// container, the input element and the document, and hands each event to the key encoding,
// the text input or the mouse reporter in input/ (ADR 047, ADR 049, ADR 061);
// dispose() removes every listener (ADR 065).
import { browserClock, type Clock } from './core/clock';
import type { MouseController } from './core/mouse-controller';
import type { TerminalContext } from './core/terminal-context';
import { isPrintableKey, plainKeySequence } from './input/key-encoding';
import { MouseReporter } from './input/mouse-report';
import { beforeInputText, removeCompositionText, SentText } from './input/text-input';
import { DisposableStore, listen } from './lifecycle/disposable-store';

/** What the terminal sends input through; mouseReport is true for a mouse report (webtty, ADR 051). */
export type InputSink = (data: string, mouseReport?: boolean) => void;

/** Where the input goes. */
export interface InputTargets {
  /** Takes what goes to the PTY: text and escape sequences. */
  send: InputSink;
  /** Copies the selection for Cmd+C; true when there was one. */
  copySelection(): boolean;
  /** Encodes the mouse reports. */
  readonly mouse: Pick<MouseController, 'encode'>;
}

/**
 * Attaches keyboard, IME and mouse listeners to a container and converts their events
 * to terminal input data.
 */
export class InputHandler {
  private readonly mouse: MouseReporter;
  // What each path last sent: a browser may report the same text on a second one
  private readonly keyText: SentText;
  private readonly composedText: SentText;
  private readonly insertedText: SentText;
  private readonly listeners = new DisposableStore();
  private isComposing = false;

  /** `clock` is what the echoes are told by. */
  constructor(
    private readonly terminal: TerminalContext,
    private readonly targets: InputTargets,
    { now }: Pick<Clock, 'now'> = browserClock,
  ) {
    this.keyText = new SentText(now);
    this.composedText = new SentText(now);
    this.insertedText = new SentText(now);
    this.mouse = new MouseReporter(
      terminal.element,
      {
        hasMouseTracking: () => terminal.wasmTerm.hasMouseTracking(),
        encode: (event) => targets.mouse.encode(event),
      },
      targets.send,
    );
    this.attach(terminal);
  }

  /** Adds the listeners, in upstream's order. */
  private attach({ element: container, textarea }: TerminalContext): void {
    // No default focus outline on the container, which prepareContainer made focusable
    container.style.outline = 'none';
    // Move and release are heard on the document, so a drag keeps reporting past the
    // terminal's edge (webtty, ADR 049)
    const doc = container.ownerDocument;
    const store = this.listeners;
    store.add(listen(container, 'keydown', (e) => this.handleKeyDown(e)));
    // Paste is not handled here: webtty's capture listener on the container takes every
    // paste event first and sends it (ADR 037), and a cancelled paste fires no
    // insertFromPaste beforeinput. (webtty)
    store.add(listen(textarea, 'beforeinput', (e) => this.handleBeforeInput(e)));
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
    this.targets.send(data);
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
      if (this.targets.copySelection()) event.preventDefault();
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
      const data = this.terminal.options.engine.encodeKey(event, this.terminal.wasmTerm.getMode(1));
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

    this.targets.send(output);
    if (data) this.insertedText.record(data);
  }

  private handleCompositionStart(): void {
    this.isComposing = true;
  }

  private handleCompositionEnd(event: CompositionEvent): void {
    this.isComposing = false;
    const data = event.data;
    if (data && !this.insertedText.isRepeatedBy(data)) {
      this.targets.send(data);
      this.composedText.record(data);
    }
    removeCompositionText(this.terminal.element);
  }

  /** Removes every listener; a second call does nothing. */
  dispose(): void {
    this.listeners.dispose();
  }
}
