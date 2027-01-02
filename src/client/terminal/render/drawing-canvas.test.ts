import { describe, expect, test } from 'bun:test';
import { createDomWindow } from '../../test-support/dom-window';
import { recordingContext } from '../../test-support/recording-context';
import { DEFAULT_THEME } from './default-theme';
import { createDrawingCanvas, DrawingCanvas } from './drawing-canvas';
import type { PaintSettings } from './renderable';

describe('createDrawingCanvas', () => {
  test('inserts a positioned canvas the mouse passes through before the element', () => {
    const inserted: unknown[] = [];
    const made = { style: {} } as HTMLCanvasElement;
    const element = {
      parentNode: { insertBefore: (node: unknown, before: unknown) => inserted.push(node, before) },
    } as unknown as HTMLCanvasElement;
    const result = createDrawingCanvas({ createElement: () => made } as never, element);
    expect(result).toBe(made);
    expect({ ...made.style }).toEqual({
      position: 'absolute',
      pointerEvents: 'none',
      display: 'block',
    } as CSSStyleDeclaration);
    expect(inserted).toEqual([made, element]);
  });

  test('an element outside the document is left alone', () => {
    const made = { style: {} } as HTMLCanvasElement;
    const element = { parentNode: null } as unknown as HTMLCanvasElement;
    expect(createDrawingCanvas({ createElement: () => made } as never, element)).toBe(made);
  });
});

describe('DrawingCanvas', () => {
  /** One over an element in a document, with 10 × 20 px cells at two device pixels each. */
  function drawing() {
    const dom = createDomWindow();
    const { ctx, calls } = recordingContext();
    const element = dom.document.createElement('canvas');
    dom.document.body.append(element);
    const createElement = (tag: string) =>
      Object.assign(dom.document.createElement(tag), { getContext: () => ctx });
    const settings: PaintSettings = {
      fontSize: 15,
      fontFamily: 'monospace',
      theme: DEFAULT_THEME,
      devicePixelRatio: 2,
      metrics: { width: 10, height: 20, baseline: 15 },
    };
    const surface = new DrawingCanvas(element, settings, { createElement } as never);
    return { dom, element, settings, surface, calls };
  }

  test('fits after a resize to its size, until the size, a cell or the ratio is another', () => {
    const { dom, surface, settings } = drawing();
    expect(surface.fits(8, 9)).toBe(false);
    surface.resize(8, 5, 9);
    expect(surface.fits(8, 9)).toBe(true);
    expect([surface.fits(7, 9), surface.fits(8, 10)]).toEqual([false, false]);
    settings.devicePixelRatio = 3;
    expect(surface.fits(8, 9)).toBe(false);
    settings.devicePixelRatio = 2;
    settings.metrics = { ...settings.metrics, width: 11 };
    expect(surface.fits(8, 9)).toBe(false);
    dom.close();
  });

  test('does not fit once the browser has restored its context, until the next resize', () => {
    const { dom, surface } = drawing();
    surface.resize(8, 5, 9);
    surface.canvas.dispatchEvent(new dom.window.Event('contextrestored'));
    expect(surface.fits(8, 9)).toBe(false);
    surface.resize(8, 5, 9);
    expect(surface.fits(8, 9)).toBe(true);
    dom.close();
  });

  test('clear() removes what was there before it fills, for a background one can see through', () => {
    const { dom, surface, calls } = drawing();
    surface.resize(8, 5, 9);
    calls.length = 0;
    surface.clear();
    const drawn = calls.filter((c) => /^(clearRect|fillRect)/.test(c));
    expect(drawn).toEqual(['clearRect(0,0,160,360)', 'fillRect(0,0,160,360)']);
    dom.close();
  });

  test('dispose removes the canvas and leaves the element', () => {
    const { dom, element, surface } = drawing();
    expect([...dom.document.body.children]).toEqual([surface.canvas, element]);
    surface.dispose();
    expect([...dom.document.body.children]).toEqual([element]);
    dom.close();
  });
});
