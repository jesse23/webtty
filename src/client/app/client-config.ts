// The config the page reads, and the one call that fetches it from the server
// (service + types, ADR 009, ADR 060). What the server sends is pinned to these types in
// native/webtty/tests/e2e-routes.test.ts.

/** A single keyboard binding: intercepts `key`+`mods` and sends `chars` to the PTY. */
export interface KeyboardBinding {
  /** Key name matched case-insensitively against `KeyboardEvent.key` (e.g. `"enter"`, `"arrowup"`, `"a"`). */
  key: string;
  /** Modifier keys that must be active — and no others — for this binding to match. Accepted values: `"shift"`, `"ctrl"`, `"alt"`, `"meta"`. Order irrelevant. Unknown values are filtered out at config load time. */
  mods?: string[];
  /** Byte sequence sent verbatim to the PTY. Standard JSON escapes apply (`\r`, `\uXXXX`, etc.). */
  chars: string;
}

/** Terminal color palette. All keys are optional; omitted keys fall back to the Campbell defaults. */
export interface Theme {
  /** Terminal background. */
  background?: string;
  /** Default text color. */
  foreground?: string;
  /** Cursor color. */
  cursor?: string;
  /** Selection highlight (background). */
  selection?: string;
  /** Text colour inside the selection. Defaults to `background`. */
  selectionForeground?: string;
  /** Background of find matches (ADR 055). Defaults to Ghostty's `#FFE082`. */
  searchBackground?: string;
  /** Text colour of find matches. Defaults to `#000000`. */
  searchForeground?: string;
  /** Background of the selected find match. Defaults to Ghostty's `#F2A57E`. */
  searchSelectedBackground?: string;
  /** Text colour of the selected find match. Defaults to `#000000`. */
  searchSelectedForeground?: string;
  /** Colour of the padding set by the `padding` setting. Defaults to `background`. The sub-cell leftover from fitting is not coloured by this: the client extends the edge cells' own background into it. */
  padding?: string;
  /** ANSI 0. */
  black?: string;
  /** ANSI 1. */
  red?: string;
  /** ANSI 2. */
  green?: string;
  /** ANSI 3. */
  yellow?: string;
  /** ANSI 4. */
  blue?: string;
  /** ANSI 5. */
  purple?: string;
  /** ANSI 6. */
  cyan?: string;
  /** ANSI 7. */
  white?: string;
  /** ANSI 8. */
  brightBlack?: string;
  /** ANSI 9. */
  brightRed?: string;
  /** ANSI 10. */
  brightGreen?: string;
  /** ANSI 11. */
  brightYellow?: string;
  /** ANSI 12. */
  brightBlue?: string;
  /** ANSI 13. */
  brightPurple?: string;
  /** ANSI 14. */
  brightCyan?: string;
  /** ANSI 15. */
  brightWhite?: string;
}

/**
 * What a right-click does when the app does not take it (it takes it while it tracks the
 * mouse, unless Shift is held): `"contextMenu"` shows the browser menu; `"copyPaste"`
 * copies and clears a selection, or shows the menu without one; `"paste"` pastes the
 * clipboard; `"none"` does nothing. See ADR 051.
 */
export type RightClickBehavior = 'contextMenu' | 'copyPaste' | 'paste' | 'none';

/**
 * Which of the light and dark themes is used: `"auto"` follows the browser's
 * `prefers-color-scheme`, which follows the system. See ADR 078.
 */
export type ColorScheme = 'auto' | 'light' | 'dark';

/**
 * What `GET /api/config` sends, in this order: the settings the page needs, each with its
 * default where the config file has none. The server's own (port, shell, env …) stay out.
 */
export interface ClientConfig {
  /** Initial terminal width in columns. */
  cols: number;
  /** Initial terminal height in rows. */
  rows: number;
  /** Font size in px. */
  fontSize: number;
  /** CSS font-family stack. */
  fontFamily: string;
  /** Default cursor shape. Apps override at runtime via DECSCUSR — this is the startup default only. */
  cursorStyle: 'block' | 'bar' | 'underline';
  /** Default blink state. Apps override at runtime via DECSCUSR — this is the startup default only. */
  cursorStyleBlink: boolean;
  /** PTY history buffer in bytes; for the replay on reload. Legacy: the page does not read it, but it is still sent. */
  scrollback: number;
  /** Terminal history in lines; `0` = no line limit. History is also capped at 32 MiB. See ADR 046. */
  scrollbackLines: number;
  /** Terminal color palette. With `lightTheme` or `darkTheme`, the one for a scheme that has none of its own. */
  theme: Theme;
  /** The palette in the light scheme; `theme` if unset. */
  lightTheme?: Theme;
  /** The palette in the dark scheme; `theme` if unset. */
  darkTheme?: Theme;
  /** Which scheme applies; it does nothing without `lightTheme` or `darkTheme`. See {@link ColorScheme}. */
  colorScheme: ColorScheme;
  /** Copy a mouse selection to the clipboard when the button is released (kitty / Windows Terminal style). A drag the app receives is not a selection. */
  copyOnSelect: boolean;
  /** What a right-click does when the app does not take it; see {@link RightClickBehavior}. */
  rightClickBehavior: RightClickBehavior;
  /** Let programs write the clipboard with OSC 52 (write only: reads are never answered). `false` ignores the writes. */
  clipboardWrite: boolean;
  /** Put a 🔔 in front of the tab title when a program rings the bell (BEL), until the terminal is focused or a key is pressed, as Ghostty's `bell-features = title`. Bells replayed on reconnect are ignored. */
  bellTitle: boolean;
  /** Let programs show desktop notifications with OSC 9 and OSC 777, as Ghostty's `desktop-notifications`: shown while the terminal is not focused, once the browser grants permission. Notifications replayed on reconnect are ignored. `false` ignores them. */
  desktopNotifications: boolean;
  /** Mouse wheel scroll speed multiplier for apps with mouse tracking. `1` = one SGR per tick. Values `< 1` reduce rate; values `> 1` send multiple SGRs per tick. Must be `> 0`. */
  mouseScrollSpeed: number;
  /** Padding in px around the terminal canvas, on all four sides. `0` = none. Coloured by `theme.padding`, or `theme.background` if that is unset. */
  padding: number;
  /** Custom key-to-sequence bindings. Merged with built-in defaults by `(key, mods)` identity. */
  keyboardBindings: KeyboardBinding[];
  /**
   * Whether the shells run behind Windows ConPTY, which keeps its own screen without
   * scrollback (ADR 077). Not a setting: it is the server's platform, not the browser's.
   */
  conpty: boolean;
}

/** The part of `fetch` the loader uses, so a test passes a fake. */
export type ConfigFetch = (url: string) => Promise<Pick<Response, 'json'>>;

/**
 * The config as the server resolves it, fetched on every page load so an edited config
 * file takes effect on the next reload (ADR 009). The body is trusted as is, as before.
 */
export async function loadClientConfig(fetch: ConfigFetch): Promise<ClientConfig> {
  return fetch('/api/config').then((r) => r.json());
}
