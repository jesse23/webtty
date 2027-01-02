// The theme in use (object, ADR 078): picks the config's light or dark theme, by the
// configured scheme or the browser's, and says when that changes. With neither of them set
// it is `theme`, for good, and no scheme is known.

import { type Disposable, DisposableStore, listen } from '../lifecycle/disposable-store';
import { EventEmitter, type IEvent } from '../lifecycle/event-emitter';
import type { ClientWindow } from './browser-env';
import type { ClientConfig, Theme } from './client-config';
import { toTerminalTheme } from './terminal-config';

/** The browser's setting, which follows the system's where the system has one. */
export const DARK_QUERY = '(prefers-color-scheme: dark)';

/** The theme as the features read it: each time they colour something, as it can change. */
export interface ThemeSource {
  /** The scheme in use; undefined when the config has no light and no dark theme. */
  readonly scheme: 'light' | 'dark' | undefined;
  /** The config's theme for it, `padding` included. */
  readonly config: Theme;
  /** The same in the terminal's names (ADR 036). */
  readonly terminal: Record<string, string>;
  /** Fires after the three above changed. */
  readonly onChange: IEvent<void>;
}

/** The config keys the theme depends on. */
export type ThemeConfig = Pick<ClientConfig, 'theme' | 'lightTheme' | 'darkTheme' | 'colorScheme'>;

/** Follows the scheme for as long as the page lives; `dispose` stops it. */
export class ClientTheme implements ThemeSource, Disposable {
  scheme: 'light' | 'dark' | undefined;
  config: Theme = {};
  terminal: Record<string, string> = {};
  private readonly store = new DisposableStore();
  private readonly changes = this.store.add(new EventEmitter<void>());
  readonly onChange = this.changes.event;

  constructor(
    private readonly themes: ThemeConfig,
    win: Pick<ClientWindow, 'matchMedia'>,
  ) {
    const { lightTheme, darkTheme, colorScheme } = themes;
    if (!lightTheme && !darkTheme) {
      this.use(undefined);
      return;
    }
    if (colorScheme !== 'auto') {
      this.use(colorScheme);
      return;
    }
    const dark = win.matchMedia(DARK_QUERY);
    const follow = () => this.use(dark.matches ? 'dark' : 'light');
    follow();
    this.store.add(
      listen(dark, 'change', () => {
        follow();
        this.changes.fire();
      }),
    );
  }

  dispose(): void {
    this.store.dispose();
  }

  private use(scheme: 'light' | 'dark' | undefined): void {
    const { theme, lightTheme, darkTheme } = this.themes;
    this.scheme = scheme;
    this.config = (scheme === 'light' ? lightTheme : scheme && darkTheme) ?? theme ?? {};
    this.terminal = toTerminalTheme(this.config);
  }
}
