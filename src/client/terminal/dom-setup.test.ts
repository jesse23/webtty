import { afterEach, describe, expect, test } from 'bun:test';
import { createDomWindow, type DomWindow } from '../test-support/dom-window';
import { recordListeners } from '../test-support/recording-target';
import {
  anchorTextarea,
  createInputTextarea,
  createTerminalCanvas,
  cursorCellOffset,
  focusTextareaOnPress,
  prepareContainer,
  setStylePx,
} from './dom-setup';

// The DOM a Terminal builds, on a happy-dom document.

let dom: DomWindow;
afterEach(async () => {
  await dom.close();
});

function setup() {
  dom = createDomWindow();
  const container = dom.document.createElement('div');
  dom.document.body.appendChild(container);
  return { document: dom.document, window: dom.window, container };
}

describe('the container', () => {
  test('becomes focusable, contenteditable and labelled; its Disposable keeps the tabindex', () => {
    const { container } = setup();
    const prepared = prepareContainer(container);
    const attributes = () =>
      Object.fromEntries(
        [...container.attributes].filter((a) => a.name !== 'style').map((a) => [a.name, a.value]),
      );
    expect(attributes()).toEqual({
      tabindex: '0',
      contenteditable: 'true',
      role: 'textbox',
      'aria-label': 'Terminal input',
      'aria-multiline': 'true',
    });
    // happy-dom reads the shorthand back as 'none none'
    expect(container.style.outline).toStartWith('none');
    prepared.dispose();
    expect(attributes()).toEqual({ tabindex: '0' });
  });

  test('a tabindex already set is kept', () => {
    const { container } = setup();
    container.setAttribute('tabindex', '-1');
    prepareContainer(container);
    expect(container.getAttribute('tabindex')).toBe('-1');
  });

  test("the browser's own editing of the container is cancelled, a child's is not", () => {
    const { container, document, window } = setup();
    const child = document.createElement('span');
    container.appendChild(child);
    prepareContainer(container);
    const own = new window.InputEvent('beforeinput', { cancelable: true, bubbles: true });
    container.dispatchEvent(own);
    const childs = new window.InputEvent('beforeinput', { cancelable: true, bubbles: true });
    child.dispatchEvent(childs);
    expect([own.defaultPrevented, childs.defaultPrevented]).toEqual([true, false]);
  });

  test('its Disposable removes the cancelling listener (ADR 065)', () => {
    const { container, window } = setup();
    const recorded = recordListeners(container, 'container');
    prepareContainer(container).dispose();
    expect(recorded.active).toEqual([]);
    const own = new window.InputEvent('beforeinput', { cancelable: true, bubbles: true });
    container.dispatchEvent(own);
    expect(own.defaultPrevented).toBe(false);
  });
});

describe('the canvas and textarea', () => {
  test('the canvas is a block with the default arrow', () => {
    const { document } = setup();
    const canvas = createTerminalCanvas(document);
    expect([canvas.tagName, canvas.style.display, canvas.style.cursor]).toEqual([
      'CANVAS',
      'block',
      'default',
    ]);
  });

  test('the textarea is focusable, unassisted and clipped away', () => {
    const { document } = setup();
    const textarea = createInputTextarea(document);
    expect(
      ['autocorrect', 'autocapitalize', 'spellcheck', 'tabindex', 'aria-label'].map((name) =>
        textarea.getAttribute(name),
      ),
    ).toEqual(['off', 'off', 'false', '0', 'Terminal input']);
    const { style } = textarea;
    expect([style.position, style.width, style.height, style.opacity, style.clipPath]).toEqual([
      'absolute',
      '1px',
      '1px',
      '0',
      'inset(50%)',
    ]);
    expect([style.overflow, style.whiteSpace, style.resize]).toEqual(['hidden', 'nowrap', 'none']);
  });

  test('a press or a tap on the canvas focuses the textarea, default prevented', () => {
    const { document, window, container } = setup();
    const canvas = createTerminalCanvas(document);
    const textarea = createInputTextarea(document);
    container.append(canvas, textarea);
    const recorded = recordListeners(canvas, 'canvas');
    focusTextareaOnPress(canvas, textarea);
    expect(recorded.added.map((r) => r.type)).toEqual(['mousedown', 'touchend']);
    const press = new window.MouseEvent('mousedown', { cancelable: true });
    canvas.dispatchEvent(press);
    expect([press.defaultPrevented, document.activeElement]).toEqual([true, textarea]);
    textarea.blur();
    const tap = new window.Event('touchend', { cancelable: true });
    canvas.dispatchEvent(tap);
    expect([tap.defaultPrevented, document.activeElement]).toEqual([true, textarea]);
  });

  test('the press-to-focus Disposable removes both listeners, once (ADR 065)', () => {
    const { document } = setup();
    const canvas = createTerminalCanvas(document);
    const textarea = createInputTextarea(document);
    const recorded = recordListeners(canvas, 'canvas');
    const listeners = focusTextareaOnPress(canvas, textarea);
    listeners.dispose();
    listeners.dispose();
    expect(recorded.active).toEqual([]);
    expect(recorded.removed).toHaveLength(2);
  });
});

describe('anchorTextarea', () => {
  test('moves the textarea onto the cell, one cell high', () => {
    const { document } = setup();
    const textarea = createInputTextarea(document);
    anchorTextarea(textarea, { left: 16, top: 32 }, 16);
    const { style } = textarea;
    expect([style.position, style.left, style.top, style.width, style.height]).toEqual([
      'absolute',
      '16px',
      '32px',
      '1px',
      '16px',
    ]);
  });

  test('puts back an absolute position the textarea lost', () => {
    const { document } = setup();
    const textarea = createInputTextarea(document);
    textarea.style.position = 'fixed';
    anchorTextarea(textarea, { left: 0, top: 0 }, 16);
    expect(textarea.style.position).toBe('absolute');
  });

  test('leaves the textarea alone while the right-click copy flow holds it', () => {
    const { document } = setup();
    const textarea = createInputTextarea(document);
    textarea.style.position = 'fixed';
    textarea.style.pointerEvents = 'auto';
    textarea.style.left = '300px';
    anchorTextarea(textarea, { left: 16, top: 32 }, 16);
    expect([textarea.style.position, textarea.style.left]).toEqual(['fixed', '300px']);
  });
});

describe('cursorCellOffset', () => {
  const grid = { cols: 80, rows: 24 };
  const cell = { width: 9, height: 18 };
  const canvas = { left: 0, top: 0 };

  test('puts the spot at the cursor cell', () => {
    expect(cursorCellOffset({ x: 10, y: 5 }, 0, grid, cell, canvas)).toEqual({
      left: 90,
      top: 90,
    });
  });

  test('offsets by the canvas position inside the padding', () => {
    expect(cursorCellOffset({ x: 0, y: 0 }, 0, grid, cell, { left: 12, top: 8 })).toEqual({
      left: 12,
      top: 8,
    });
  });

  test('moves down with the scrollback offset', () => {
    expect(cursorCellOffset({ x: 0, y: 5 }, 3, grid, cell, canvas).top).toBe(8 * 18);
  });

  test('stays on the last row once the cursor scrolls out of view', () => {
    expect(cursorCellOffset({ x: 0, y: 20 }, 100, grid, cell, canvas).top).toBe(23 * 18);
  });

  test('clamps a pending-wrap cursor to the last column', () => {
    expect(cursorCellOffset({ x: 80, y: 0 }, 0, grid, cell, canvas).left).toBe(79 * 9);
  });
});

describe('setStylePx', () => {
  /** An element whose style records each write. */
  function element() {
    const writes: string[] = [];
    const style = new Proxy(
      { left: '', top: '', width: '', height: '' },
      {
        set: (target, prop, value) => {
          writes.push(`${String(prop)}=${value}`);
          return Reflect.set(target, prop, value);
        },
      },
    );
    return { el: { style }, writes };
  }

  test('writes a changed value in pixels, and an unchanged one not at all', () => {
    const { el, writes } = element();
    setStylePx(el, 'left', 12);
    setStylePx(el, 'left', 12);
    setStylePx(el, 'height', 18.5);
    expect(writes).toEqual(['left=12px', 'height=18.5px']);
  });
});
