// The mouse reports asked of both engines: every tracking mode, format, button and action,
// on the grid and outside of it (constants, ADR 079).

import type { Case } from './differences';

const GEOMETRY = {
  screenWidth: 320,
  screenHeight: 160,
  cellWidth: 8,
  cellHeight: 16,
  paddingTop: 0,
  paddingRight: 0,
  paddingBottom: 0,
  paddingLeft: 0,
};
/** One case for each combination. */
export const MOUSE_CASES: Case[] = [0, 9, 1000, 1002, 1003].flatMap((tracking) =>
  [0, 1005, 1006, 1015, 1016].flatMap((format) =>
    (['left', 'right', 'four', 'eight', null] as const).flatMap((button) =>
      (['press', 'release', 'motion'] as const).flatMap((action) =>
        [
          [20, 40],
          [-5, 500],
        ].map(
          ([x, y]): Case => ({
            name: `mouse ${tracking}/${format} ${button} ${action} at ${x},${y}`,
            input: `\x1b[?${tracking}h\x1b[?${format}h`,
            ask: (t) => {
              t.setMouseGeometry(GEOMETRY);
              const anyButtonPressed = button !== null;
              return t.encodeMouse({ action, button, mods: 1, x, y, anyButtonPressed });
            },
          }),
        ),
      ),
    ),
  ),
);
