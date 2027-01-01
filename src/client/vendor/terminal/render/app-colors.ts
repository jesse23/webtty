// webtty (ADR 073, ADR 061, ADR 078), not from upstream.
// The app's colours (object): puts the default colours a program changed (OSC 10/11/12,
// reverse screen) into the theme every painter draws with, takes them out again when they
// are reset, follows a change of the theme, and tells the embedder, which colours the space around the canvas.

import type { ColorOverrides } from '../../engine/engine-types';
import { EventEmitter } from '../event-emitter';
import type { ITheme } from '../interfaces';
import type { Disposable } from '../lifecycle/disposable-store';
import { DEFAULT_THEME } from './default-theme';
import type { PaintSettings } from './renderable';

/** The default colours the app changed, as CSS; an absent one is the theme's. */
export interface AppColorValues {
  readonly foreground?: string;
  readonly background?: string;
  readonly cursor?: string;
}

const NO_OVERRIDES: ColorOverrides = { foreground: null, background: null, cursor: null };

/** 0xRRGGBB as CSS, or undefined for a colour the app did not change. */
function toCSS(rgb: number | null): string | undefined {
  return rgb === null ? undefined : `#${rgb.toString(16).padStart(6, '0')}`;
}

/**
 * Follows the engine's colour overrides, once per frame. While there is none, the theme is
 * the configured one, so what is painted does not depend on this class. Selection, search
 * and ANSI colours are never touched.
 */
export class AppColors implements Disposable {
  private theme: Required<ITheme>;
  // setTheme() was called since the last frame
  private themeChanged = false;
  private seen = NO_OVERRIDES;
  private values: AppColorValues = {};
  private readonly changes = new EventEmitter<AppColorValues>();
  /** Fires in the frame that first paints the new colours, before it paints. */
  readonly onChange = this.changes.event;

  /**
   * `given` is the theme option: the block cursor's text colour stays if it sets one.
   * `unfilled` is `unfilledBackground` while the app set no background.
   */
  constructor(
    private readonly settings: PaintSettings,
    private given: ITheme = {},
    private unfilled?: number
  ) {
    this.theme = settings.theme;
    settings.unfilledBackground = unfilled;
  }

  /** Replaces the theme option; the next frame paints it, the app's colours over it. (ADR 078) */
  setTheme(given: ITheme, unfilled?: number): void {
    this.given = given;
    this.unfilled = unfilled;
    this.theme = { ...DEFAULT_THEME, ...given };
    this.themeChanged = true;
  }

  /** The colours painted now that differ from the theme's. */
  get current(): AppColorValues {
    return this.values;
  }

  /**
   * Takes this frame's overrides and returns whether the colours changed, so every row must
   * be repainted. The engine returns the same object until one changes, so an ordinary frame
   * costs one comparison.
   */
  follow(next: ColorOverrides = NO_OVERRIDES): boolean {
    const last = this.seen;
    if (next === last && !this.themeChanged) return false;
    this.seen = next;
    if (
      !this.themeChanged &&
      next.foreground === last.foreground &&
      next.background === last.background &&
      next.cursor === last.cursor
    ) {
      return false;
    }
    this.themeChanged = false;
    const foreground = toCSS(next.foreground);
    const background = toCSS(next.background);
    const cursor = toCSS(next.cursor);
    this.values = { foreground, background, cursor };
    const { theme, given, settings } = this;
    settings.theme = {
      ...theme,
      foreground: foreground ?? theme.foreground,
      background: background ?? theme.background,
      cursor: cursor ?? theme.cursor,
      // As in Ghostty, the text under the block cursor takes the background
      cursorAccent: given.cursorAccent ?? background ?? theme.cursorAccent,
    };
    settings.unfilledBackground = next.background ?? this.unfilled;
    this.changes.fire(this.values);
    return true;
  }

  /** Drops the listeners. */
  dispose(): void {
    this.changes.dispose();
  }
}
