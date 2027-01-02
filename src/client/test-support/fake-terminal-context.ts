// A TerminalContext for the tests of Terminal's parts (test fake, ADR 064): a grid of 20 × 5
// at the bottom of the scrollback, and whatever else of the terminal the test gives.

import type { EngineTerminal, MouseInput } from '../engine/engine-types';
import type { RendererView, TerminalContext } from '../terminal/terminal-context';
import type { ITerminalOptions } from '../terminal/terminal-options';
import { terminalOptions } from './plain-options';

/** The parts of a context a test gives; of the engine, the renderer and the DOM any slice. */
export interface ContextSlice
  extends Partial<
    Omit<TerminalContext, 'options' | 'engine' | 'renderer' | 'element' | 'canvas' | 'textarea'>
  > {
  options?: Partial<ITerminalOptions>;
  engine?: Partial<EngineTerminal>;
  renderer?: Partial<RendererView>;
  element?: object;
  canvas?: object;
  textarea?: object;
}

/** `slice` as a context. A getter in it stays one: the parts read the context each time. */
export function terminalContext(slice: ContextSlice): TerminalContext {
  const { options, ...given } = Object.getOwnPropertyDescriptors(slice);
  const context = { cols: 20, rows: 5, viewportY: 0, options: terminalOptions(slice.options) };
  return Object.defineProperties(context, given) as unknown as TerminalContext;
}

/**
 * What a mouse report needs of a context, on a grid of 1 px cells at the client origin: the
 * engine's encoder, which adds each event to `encoded` and answers with its `text`.
 */
export function mouseTracking(
  encoded: MouseInput[],
  text: (input: MouseInput) => string,
  tracking: () => boolean = () => true,
) {
  return {
    canvas: { getBoundingClientRect: () => ({ left: 0, top: 0 }) },
    renderer: { scrollOffset: 0, getMetrics: () => ({ width: 1, height: 1 }) },
    engine: {
      hasMouseTracking: tracking,
      setMouseGeometry: () => {},
      encodeMouse: (input: MouseInput) => {
        encoded.push(input);
        return new TextEncoder().encode(text(input));
      },
    },
  };
}
