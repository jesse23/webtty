// The Terminal's options and theme from the client config (util, pure; ADR 011, ADR 036,
// ADR 046, ADR 051, ADR 052, ADR 056, ADR 078), which has names of its own: Windows
// Terminal's for the colours (`purple`, `brightPurple`, `selection`), where the terminal's
// `ITheme` has xterm.js' (`magenta`, `brightMagenta`, `selectionBackground`). The engine and
// the theme in use come in as arguments.

import type { ITerminalOptions, TerminalEngine } from '../terminal';
import type { ClientConfig } from './client-config';
import type { ThemeSource } from './client-theme';

/** The options `new Terminal()` gets, one place mapping webtty's config names to its own. */
export function toTerminalOptions(
  config: ClientConfig,
  theme: Pick<ThemeSource, 'terminal' | 'scheme'>,
  engine: TerminalEngine,
): ITerminalOptions {
  return {
    engine,
    cols: config.cols,
    rows: config.rows,
    cursorStyle: config.cursorStyle,
    cursorBlink: config.cursorStyleBlink,
    fontSize: config.fontSize,
    fontFamily: config.fontFamily,
    scrollbackLines: config.scrollbackLines,
    mouseScrollSpeed: config.mouseScrollSpeed,
    // The terminal copies a mouse selection on mouseup, once, only when this is on (ADR 011).
    // A drag the app takes, while it tracks the mouse and Shift is up, selects nothing.
    copyOnSelect: config.copyOnSelect,
    // What a right-click the app does not take does; the terminal handles every
    // contextmenu, and asks for a paste through onPasteRequest (ADR 051)
    rightClickBehavior: config.rightClickBehavior,
    // Programs may write the clipboard with OSC 52; off, Ghostty ignores it (ADR 052)
    clipboardWrite: config.clipboardWrite,
    // Programs may ask for desktop notifications with OSC 9 / OSC 777 (ADR 056)
    desktopNotifications: config.desktopNotifications,
    // ConPTY keeps its screen on a resize, so the terminal must as well (ADR 077)
    resizePullScrollback: !config.conpty,
    theme: theme.terminal,
    colorScheme: theme.scheme,
  };
}

/** The theme keys webtty's config uses, read by the mapping. */
interface ThemeKeys {
  background?: string;
  foreground?: string;
  cursor?: string;
  selection?: string;
  selectionForeground?: string;
  padding?: string;
  purple?: string;
  brightPurple?: string;
  [ansiKey: string]: string | undefined;
}

/**
 * The config theme in the terminal's names. The terminal ignores a key it does not know, so
 * without this ANSI purple and the selection would have its own default colours.
 */
export function toTerminalTheme(themeConfig: object): Record<string, string> {
  const theme = themeConfig as ThemeKeys;
  const {
    padding: _padding,
    purple,
    brightPurple,
    selection,
    selectionForeground,
    ...rest
  } = theme;
  const mapped: Record<string, string | undefined> = {
    ...rest,
    magenta: purple,
    brightMagenta: brightPurple,
    selectionBackground: selection,
    // Ghostty's own rule: the selected text takes the background colour, unless a
    // selection foreground is given. Without `selection` the terminal's defaults apply.
    selectionForeground:
      selectionForeground ?? (selection !== undefined ? theme.background : undefined),
  };
  const out: Record<string, string> = {};
  for (const [key, value] of Object.entries(mapped)) {
    if (value !== undefined) out[key] = value;
  }
  return out;
}
