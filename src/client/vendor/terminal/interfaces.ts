// Derived from coder/ghostty-web lib/interfaces.ts (MIT, see LICENSE and PROVENANCE.md in terminal/).
// The xterm.js-compatible public types (types): the terminal's options and theme, the
// addon and disposable contracts, and the event signature the emitters implement.

import type { TerminalEngine } from '../engine/engine-types';
import type { RightClickBehavior } from './mouse-route';

/** What `new Terminal(options)` takes; the page passes every one, from its config. */
export interface ITerminalOptions {
  /** Makes the terminal's engine, and a new one on `reset()`; it also encodes the keys. */
  engine: TerminalEngine;
  /** The grid until the first `resize()`. */
  cols: number;
  rows: number;
  cursorStyle: 'block' | 'underline' | 'bar';
  cursorBlink: boolean;
  theme: ITheme;
  /** The theme's scheme, told to programs that ask; undefined, none is. (webtty, ADR 078) */
  colorScheme: 'light' | 'dark' | undefined;
  /** History in lines, 0 for no line limit. (webtty, ADR 046) */
  scrollbackLines: number;
  fontSize: number;
  fontFamily: string;
  /** Wheel ticks per line or page wheel event while the app tracks the mouse. */
  mouseScrollSpeed: number;
  /** Copy a mouse selection to the clipboard when it is made. (webtty) */
  copyOnSelect: boolean;
  /** What a right-click the app does not take does. (webtty, ADR 051) */
  rightClickBehavior: RightClickBehavior;
  /** Report program clipboard writes (OSC 52) through onClipboardWrite. (webtty, ADR 052) */
  clipboardWrite: boolean;
  /** Report desktop notifications (OSC 9, OSC 777) through onDesktopNotification. (webtty, ADR 056) */
  desktopNotifications: boolean;
  /** Whether a resize may bring scrollback rows back onto the screen. (webtty, ADR 077) */
  resizePullScrollback: boolean;
}

/** The terminal's colours as CSS colour strings; unset ones keep the default theme's. */
export interface ITheme {
  foreground?: string;
  background?: string;
  cursor?: string;
  cursorAccent?: string;
  selectionBackground?: string;
  selectionForeground?: string;
  // Search matches and the selected match, Ghostty's `search-*` colours (webtty, ADR 055)
  searchBackground?: string;
  searchForeground?: string;
  searchSelectedBackground?: string;
  searchSelectedForeground?: string;

  // ANSI colors (0-15)
  black?: string;
  red?: string;
  green?: string;
  yellow?: string;
  blue?: string;
  magenta?: string;
  cyan?: string;
  white?: string;
  brightBlack?: string;
  brightRed?: string;
  brightGreen?: string;
  brightYellow?: string;
  brightBlue?: string;
  brightMagenta?: string;
  brightCyan?: string;
  brightWhite?: string;
}

/** Anything that releases what it holds; returned by every event subscription. */
export interface IDisposable {
  dispose(): void;
}

/** An xterm-style `onX` event: subscribe a listener, dispose the result to unsubscribe. */
export type IEvent<T> = (listener: (arg: T) => void) => IDisposable;

/** An addon `loadAddon` activates on the terminal and disposes with it. */
export interface ITerminalAddon {
  activate(terminal: ITerminalCore): void;
  dispose(): void;
}

/** What an addon sees of the terminal it is activated on. */
export interface ITerminalCore {
  element?: HTMLElement;
  /** The cell size, for FitAddon; set while the terminal is open (webtty, ADR 061) */
  readonly renderer?: { getMetrics(): { width: number; height: number } };
}
