// A cell for the painter tests (test support, ADR 064).

import type { EngineCell } from '../engine/cell-types';

/** A cell with a red foreground and a blue background, plus `flags`. */
export function cell(flags = 0, overrides: Partial<EngineCell> = {}): EngineCell {
  return {
    codepoint: 0x41,
    fg_r: 200,
    fg_g: 0,
    fg_b: 0,
    bg_r: 0,
    bg_g: 0,
    bg_b: 90,
    flags,
    width: 1,
    hyperlink_id: 0,
    grapheme_len: 0,
    ...overrides,
  };
}
