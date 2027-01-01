// webtty (ADR 046, ADR 047), not from upstream.
// What a terminal gets when its config does not say (constants), on either engine.

/** History in lines when the config gives none (ADR 046, ADR 047). */
export const DEFAULT_SCROLLBACK_LINES = 10000;
/** webtty's default foreground, used when the theme leaves it unset. */
export const FALLBACK_FOREGROUND = 0xcccccc;
/** webtty's default background, used when the theme leaves it unset. */
export const FALLBACK_BACKGROUND = 0x000000;
