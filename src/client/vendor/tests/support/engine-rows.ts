// The rows of an engine as tests ask for them (test support): by their place on the screen,
// where the engine counts from the oldest row of the scrollback.

import type { EngineCell } from '../../engine/cell-types';
import type { EngineTerminal } from '../../engine/engine-types';

type Rows = Pick<EngineTerminal, 'rowAt' | 'rows' | 'getScrollbackLength'>;

const screenRow = (t: Rows, y: number) => t.rowAt(t.getScrollbackLength() + y);

/** A copy of the cells of a screen row, which later output does not change. */
export function screenCells(t: Rows, y: number): EngineCell[] | null {
  return screenRow(t, y)?.cells.map((cell) => ({ ...cell })) ?? null;
}

/** The whole text of a cell of the screen. */
export function screenText(t: Rows, y: number, x: number): string {
  return screenRow(t, y)?.grapheme(x) ?? ' ';
}

/** The cells of the whole screen, row by row. */
export function viewportCells(t: Rows): EngineCell[] {
  return Array.from({ length: t.rows }, (_, y) => screenCells(t, y) ?? []).flat();
}
