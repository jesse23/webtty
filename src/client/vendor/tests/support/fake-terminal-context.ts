// A TerminalContext for the tests of Terminal's parts (test fake, ADR 064): a grid of 20 × 5
// at the bottom of the scrollback, and whatever else of the terminal the test gives.

import type { EngineTerminal } from '../../engine/engine-types';
import type { RendererView, TerminalContext } from '../../terminal/core/terminal-context';
import type { ITerminalOptions } from '../../terminal/interfaces';
import { terminalOptions } from './plain-options';

/** The parts of a context a test gives; of the engine, the renderer and the DOM any slice. */
export interface ContextSlice
  extends Partial<
    Omit<TerminalContext, 'options' | 'wasmTerm' | 'renderer' | 'element' | 'canvas' | 'textarea'>
  > {
  options?: Partial<ITerminalOptions>;
  wasmTerm?: Partial<EngineTerminal>;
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
