// Derived from coder/ghostty-web lib/terminal.ts (MIT, see LICENSE and PROVENANCE.md in ghostty-web/).
// What an option set after open() changes (util): the engine's default cursor, the
// renderer's font, the theme, or the grid size; xterm.js lets options change at runtime (ADR 061).

import type { GhosttyTerminal } from '../../engine/engine-types';
import type { ITheme } from '../interfaces';
import { type TerminalOptionValues, toEngineConfig, unfilledBackground } from './options-proxy';

/** What an option change reaches: the open terminal's engine and renderer, and its steps. */
export interface OptionChangeHost {
  /** The options, the changed one already set. */
  options(): TerminalOptionValues;
  engine():
    | Pick<GhosttyTerminal, 'setDefaultCursor' | 'setColors' | 'setColorScheme'>
    | undefined;
  renderer():
    | {
        setFontSize(size: number): void;
        setFontFamily(family: string): void;
        appColors: { setTheme(theme: ITheme, unfilledBackground?: number): void };
      }
    | undefined;
  /** Sends the program what the change made the engine reply. */
  drainReplies(): void;
  /** The cell size changed: the canvas follows it and every row is drawn again. */
  fontChanged(): void;
  resize(cols: number, rows: number): void;
}

/**
 * Applies `key`'s change from `oldValue` to `newValue`; setting the value an option already
 * has does nothing. `disableStdin` and the options read as they are used need nothing.
 */
export function applyOptionChange(
  key: keyof TerminalOptionValues,
  newValue: unknown,
  oldValue: unknown,
  host: OptionChangeHost,
): void {
  if (newValue === oldValue) return;
  const options = host.options();
  const renderer = host.renderer();
  switch (key) {
    case 'cursorBlink':
    case 'cursorStyle':
      // The engine's default; the renderer draws what the engine reports (webtty, ADR 049)
      host.engine()?.setDefaultCursor(options.cursorStyle, options.cursorBlink);
      break;
    case 'theme':
    case 'colorScheme':
      // The next frame paints it. A program told of a new scheme may ask for the colours at
      // once, so set the theme before the scheme (webtty, ADR 078)
      renderer?.appColors.setTheme(options.theme, unfilledBackground(options));
      host.engine()?.setColors(toEngineConfig(options));
      host.engine()?.setColorScheme(options.colorScheme);
      host.drainReplies();
      break;
    case 'fontSize':
      if (renderer) {
        renderer.setFontSize(options.fontSize);
        host.fontChanged();
      }
      break;
    case 'fontFamily':
      if (renderer) {
        renderer.setFontFamily(options.fontFamily);
        host.fontChanged();
      }
      break;
    case 'cols':
    case 'rows':
      host.resize(options.cols, options.rows);
      break;
  }
}
