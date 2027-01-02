// Derived from coder/ghostty-web lib/terminal.ts (MIT, see LICENSE and PROVENANCE.md in terminal/).
// Terminal's options as its parts take them (util): the engine's config and the renderer's
// options, with the theme's CSS colours as numbers (ADR 061).

import type { EngineTerminalConfig } from '../engine/engine-types';
import type { ITerminalOptions } from './terminal-options';
import type { RendererOptions } from './render/renderable';

/**
 * A CSS colour as 0xRRGGBB (`#rgb`, `#rrggbb` or `rgb(r, g, b)`), or undefined when it is
 * unset or invalid. (webtty: replaces `parseColorToHex`, which returned 0 for both; tells
 * `#000000` apart from "not given", ADR 042)
 */
export function parseThemeColor(color?: string): number | undefined {
  if (!color) return undefined;

  if (color.startsWith('#')) {
    let hex = color.slice(1);
    if (hex.length === 3) {
      hex = hex[0] + hex[0] + hex[1] + hex[1] + hex[2] + hex[2];
    }
    const value = Number.parseInt(hex, 16);
    return Number.isNaN(value) ? undefined : value;
  }

  const match = color.match(/rgb\((\d+),\s*(\d+),\s*(\d+)\)/);
  if (match) {
    const r = Number.parseInt(match[1], 10);
    const g = Number.parseInt(match[2], 10);
    const b = Number.parseInt(match[3], 10);
    return (r << 16) | (g << 8) | b;
  }

  return undefined;
}

/** The engine's config for these options: the theme's colours, history, cursor and effects. */
export function toEngineConfig(options: ITerminalOptions): EngineTerminalConfig {
  const theme = options.theme;
  // The 16 ANSI colours in palette order: the 8 normal, then the 8 bright
  const palette = [
    theme.black,
    theme.red,
    theme.green,
    theme.yellow,
    theme.blue,
    theme.magenta,
    theme.cyan,
    theme.white,
    theme.brightBlack,
    theme.brightRed,
    theme.brightGreen,
    theme.brightYellow,
    theme.brightBlue,
    theme.brightMagenta,
    theme.brightCyan,
    theme.brightWhite,
  ].map((color) => parseThemeColor(color));

  return {
    scrollbackLines: options.scrollbackLines,
    fgColor: parseThemeColor(theme.foreground),
    bgColor: parseThemeColor(theme.background),
    cursorColor: parseThemeColor(theme.cursor),
    palette,
    colorScheme: options.colorScheme,
    cursorStyle: options.cursorStyle,
    cursorBlink: options.cursorBlink,
    clipboardWrite: options.clipboardWrite,
    desktopNotifications: options.desktopNotifications,
    resizePullScrollback: options.resizePullScrollback,
  };
}

/**
 * The cell background the renderer leaves unfilled: the theme's own in the light scheme, so
 * a black cell is black there; else unset, which is black. (webtty, ADR 073, ADR 078)
 */
export function unfilledBackground(
  options: Pick<ITerminalOptions, 'theme' | 'colorScheme'>,
): number | undefined {
  return options.colorScheme === 'light' ? parseThemeColor(options.theme.background) : undefined;
}

/** The renderer's options when it is made: the font and the theme. */
export function rendererOptions(options: ITerminalOptions): RendererOptions {
  return {
    fontSize: options.fontSize,
    fontFamily: options.fontFamily,
    theme: options.theme,
    unfilledBackground: unfilledBackground(options),
  };
}
