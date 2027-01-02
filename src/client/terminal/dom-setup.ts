// Derived from coder/ghostty-web lib/terminal.ts (MIT, see LICENSE and PROVENANCE.md in terminal/).
// The DOM a Terminal builds and dispose() takes down (util): the container's
// attributes, the canvas element, the hidden input textarea, the canvas's press-to-focus,
// and the textarea anchoring done after (ADR 061, ADR 065).

import {
  type Disposable,
  DisposableStore,
  listen,
  toDisposable,
} from '../lifecycle/disposable-store';
import { mouseCursorFor } from './links/link-hover';

/** The container's role and label for screen readers and extensions, and that it is editable. */
const CONTAINER_ATTRIBUTES = {
  contenteditable: 'true',
  role: 'textbox',
  'aria-label': 'Terminal input',
  'aria-multiline': 'true',
};

/**
 * Makes the container focusable and contenteditable, so browser extensions (Vimium and
 * the like) treat it as an input and leave its keys alone, while the browser's own editing
 * of it is cancelled: input is handled by the terminal. The Disposable removes the
 * cancelling listener and the attributes, except the tabindex, as dispose always has
 * (ADR 065).
 */
export function prepareContainer(container: HTMLElement): Disposable {
  if (!container.hasAttribute('tabindex')) container.setAttribute('tabindex', '0');
  for (const [name, value] of Object.entries(CONTAINER_ATTRIBUTES)) {
    container.setAttribute(name, value);
  }
  // No default outline while it has the focus
  container.style.outline = 'none';
  const noEditing = listen(container, 'beforeinput', (e) => {
    if (e.target === container) e.preventDefault();
  });
  return toDisposable(() => {
    noEditing.dispose();
    for (const name of Object.keys(CONTAINER_ATTRIBUTES)) container.removeAttribute(name);
  });
}

/**
 * The terminal's canvas element, a block with the default arrow cursor. It draws nothing
 * itself: the renderer draws on a canvas of its own (ADR 043).
 */
export function createTerminalCanvas(doc: Document): HTMLCanvasElement {
  const canvas = doc.createElement('canvas');
  canvas.style.display = 'block';
  canvas.style.cursor = mouseCursorFor(undefined);
  return canvas;
}

/**
 * The hidden textarea keyboard input goes to. It lives inside the container so its events
 * bubble there, and is clipped away, caret included, while staying focusable for mobile
 * keyboards.
 */
export function createInputTextarea(doc: Document): HTMLTextAreaElement {
  const textarea = doc.createElement('textarea');
  textarea.setAttribute('autocorrect', 'off');
  textarea.setAttribute('autocapitalize', 'off');
  textarea.setAttribute('spellcheck', 'false');
  textarea.setAttribute('tabindex', '0');
  textarea.setAttribute('aria-label', 'Terminal input');
  const style = textarea.style;
  style.position = 'absolute';
  style.left = '0';
  style.top = '0';
  style.width = '1px';
  style.height = '1px';
  style.padding = '0';
  style.border = 'none';
  style.margin = '0';
  style.opacity = '0';
  style.clipPath = 'inset(50%)';
  style.overflow = 'hidden';
  style.whiteSpace = 'nowrap';
  style.resize = 'none';
  return textarea;
}

/**
 * Focuses the textarea on a press (desktop) or a tap (mobile) on the canvas, with the
 * default prevented first; on iOS that keeps the native caret away. The Disposable removes
 * both listeners (ADR 065).
 */
export function focusTextareaOnPress(
  canvas: HTMLCanvasElement,
  textarea: HTMLTextAreaElement,
): Disposable {
  const listeners = new DisposableStore();
  listeners.add(
    listen(canvas, 'mousedown', (ev) => {
      ev.preventDefault();
      textarea.focus();
    }),
  );
  listeners.add(
    listen(canvas, 'touchend', (ev) => {
      ev.preventDefault();
      textarea.focus();
    }),
  );
  return listeners;
}

/**
 * The cursor cell's top-left corner, in CSS pixels relative to the container's
 * padding box. `cursor.y` is relative to the bottom screen; when scrolled back by
 * `viewportY` lines the cursor moves down by that many rows, and it is kept on the
 * last visible row once it scrolls out of view. A pending-wrap cursor is kept on
 * the last column. (webtty: the input textarea is anchored here so the OS places
 * IME and dictation panels at the cursor.)
 */
export function cursorCellOffset(
  cursor: { x: number; y: number },
  viewportY: number,
  grid: { cols: number; rows: number },
  cell: { width: number; height: number },
  canvas: { left: number; top: number },
): { left: number; top: number } {
  const col = Math.min(Math.max(0, cursor.x), Math.max(0, grid.cols - 1));
  const row = Math.min(Math.max(0, cursor.y + Math.floor(viewportY)), Math.max(0, grid.rows - 1));
  return {
    left: canvas.left + col * cell.width,
    top: canvas.top + row * cell.height,
  };
}

/** The box styles setStylePx writes. */
type BoxStyleProp = 'left' | 'top' | 'width' | 'height';

/** Sets a pixel style only when it changed, so a per-frame update writes nothing. (webtty) */
export function setStylePx(
  el: { readonly style: Record<BoxStyleProp, string> },
  prop: BoxStyleProp,
  value: number,
): void {
  const px = `${value}px`;
  if (el.style[prop] !== px) el.style[prop] = px;
}

/**
 * Moves the textarea onto the cursor cell, one cell high, writing only styles that
 * changed. macOS places the dictation microphone and IME candidate window by its caret, so
 * it stays anchored before a composition starts too. (webtty)
 */
export function anchorTextarea(
  textarea: HTMLTextAreaElement,
  spot: { left: number; top: number },
  cellHeight: number,
): void {
  // The right-click copy flow repositions the textarea while it holds the selection;
  // leave it alone until that flow restores it.
  if (textarea.style.position === 'fixed' && textarea.style.pointerEvents === 'auto') return;
  if (textarea.style.position !== 'absolute') textarea.style.position = 'absolute';
  setStylePx(textarea, 'left', spot.left);
  setStylePx(textarea, 'top', spot.top);
  setStylePx(textarea, 'width', 1);
  setStylePx(textarea, 'height', cellHeight);
}
