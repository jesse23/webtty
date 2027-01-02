// Derived from coder/ghostty-web lib/selection-manager.ts (MIT, see LICENSE and PROVENANCE.md in terminal/).
// The browser menu's target (object): the hidden textarea is moved under the pointer,
// holding the selection, so a right-click menu offers Copy and Paste, and is hidden again
// once the menu closes (ADR 051, ADR 061). dispose() cancels the wait and the listeners
// for the menu to close (ADR 065).

import { type Disposable, DisposableStore, listen, toDisposable } from '../lifecycle/disposable-store';

/** How long after showing the menu, in ms, the textarea starts listening for the menu to close. */
export const CONTEXT_MENU_RESET_DELAY_MS = 10;

/** The timeout the menu's reset waits on, injected so tests run it by hand. */
export interface MenuTimers {
  setTimeout(run: () => void, ms: number): unknown;
  clearTimeout(id: unknown): void;
}

/** Moves the hidden textarea under a right-click and back. */
export class ContextMenuTextarea implements Disposable {
  // The last menu's wait and then its close listeners
  private closing = new DisposableStore();

  constructor(
    private readonly textarea: HTMLTextAreaElement,
    private readonly doc: Document,
    private readonly timers: MenuTimers = globalThis,
  ) {}

  /**
   * Puts the textarea at the pointer, one pixel, invisible but taking pointer events, with
   * `selectedText` selected in it ('' when nothing is selected: the menu still offers
   * Paste), and focuses it so the browser's menu opens on it. The default is not prevented.
   */
  show(e: Pick<MouseEvent, 'clientX' | 'clientY'>, selectedText: string): void {
    const { textarea, doc } = this;
    textarea.style.position = 'fixed';
    textarea.style.left = `${e.clientX}px`;
    textarea.style.top = `${e.clientY}px`;
    textarea.style.width = '1px';
    textarea.style.height = '1px';
    textarea.style.zIndex = '1000';
    // Pointer events on for now, so the context menu targets the textarea
    textarea.style.pointerEvents = 'auto';
    textarea.value = selectedText;
    textarea.select();
    textarea.setSelectionRange(0, selectedText.length);
    textarea.focus();

    // After a short delay, so the menu appears first, hide the textarea again on the first
    // click, contextmenu or blur, which is the menu closing. Without pointer events it goes
    // back to the cursor in the next frame (anchorTextarea)
    this.closing.dispose();
    const closing = new DisposableStore();
    this.closing = closing;
    const hide = () => {
      closing.dispose();
      textarea.style.pointerEvents = 'none';
      textarea.style.zIndex = '-10';
      textarea.value = '';
    };
    const id = this.timers.setTimeout(() => {
      closing.add(listen(doc, 'click', hide));
      closing.add(listen(doc, 'contextmenu', hide));
      closing.add(listen(textarea, 'blur', hide));
    }, CONTEXT_MENU_RESET_DELAY_MS);
    closing.add(toDisposable(() => this.timers.clearTimeout(id)));
  }

  /** Cancels a menu's wait and removes its close listeners (ADR 065). Calling it again does nothing. */
  dispose(): void {
    this.closing.dispose();
  }
}
