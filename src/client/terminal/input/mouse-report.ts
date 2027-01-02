// Derived from coder/ghostty-web lib/input-handler.ts (MIT, see LICENSE and PROVENANCE.md in terminal/).
// Mouse reports to the app (object and util): MouseReporter keeps the buttons held and the
// ones webtty took (Shift), and sends each press, release and motion as the engine's mouse
// encoder reports it (`encodeMouse`; ADR 049, ADR 051, ADR 061).

import type { MouseButton, MouseGeometry, MouseInput } from '../../engine/engine-types';
import { keyMods } from '../../engine/key-types';
import { cellDevicePixels } from '../render/device-pixel-ratio';
import type { TerminalContext } from '../terminal-context';
import { pressToApp } from './right-click';

/** A mouse event to report, at a client (viewport) position. (webtty, ADR 049) */
export type MouseEventReport = Omit<MouseInput, 'x' | 'y'> & { clientX: number; clientY: number };

/**
 * Ghostty's button for `MouseEvent.button`: 0 left, 1 middle, 2 right, and 3/4 back
 * and forward, which Ghostty reports as buttons 8/9 (codes 128/129). (webtty: upstream
 * sent `MouseEvent.button` as the code, so back was a release and forward Shift.)
 */
export const MOUSE_BUTTONS: readonly MouseButton[] = ['left', 'middle', 'right', 'eight', 'nine'];

/**
 * The button a motion report carries, from the pressed-button bitmask (bit n is
 * `MouseEvent.button` n): the lowest one held, or none, which Ghostty reports as 35.
 * (webtty: upstream sent 32 for hover, the same code as a left-button drag.)
 */
export function motionButton(pressed: number): MouseButton | null {
  for (let i = 0; i < MOUSE_BUTTONS.length; i++) {
    if (pressed & (1 << i)) return MOUSE_BUTTONS[i];
  }
  return null;
}

/**
 * Turns the container's presses and the document's moves and releases into mouse
 * reports while the app tracks the mouse. Ghostty decides what is reported: the
 * tracking mode (presses only in X10 mode 9, no motion in 1000, motion with a button in
 * 1002), motion once per cell, the padding as the nearest edge cell, and motion outside
 * the terminal only while a button is held. (webtty, ADR 049)
 */
export class MouseReporter {
  private pressed = 0;
  // Buttons pressed with Shift while the app tracks the mouse: webtty's (selection, menu),
  // so nothing about them reaches the app until they are released (webtty, ADR 051)
  private bypassed = 0;

  /** `send` gets each report with mouseReport true, which leaves the selection alone (webtty, ADR 051). */
  constructor(
    private readonly terminal: TerminalContext,
    private readonly send: (data: string, mouseReport: true) => void,
  ) {}

  /** A press on the terminal. Selection is left to the SelectionManager: nothing is prevented but back and forward. */
  down(event: MouseEvent): void {
    const tracking = this.terminal.engine.hasMouseTracking();
    if (!tracking) return;
    const button = MOUSE_BUTTONS[event.button];
    if (!button) return;
    // Shift+press is webtty's: the app gets neither it, the drag nor the release
    // (webtty, ADR 051)
    if (!pressToApp(tracking, event.shiftKey)) {
      this.bypassed |= 1 << event.button;
      return;
    }
    // Back and forward would leave the session's page (webtty)
    if (event.button >= 3) event.preventDefault();
    this.pressed |= 1 << event.button;
    this.report(event, 'press', button);
  }

  /**
   * A release anywhere in the document: outside the terminal only for a button pressed
   * in it (webtty: upstream lost a release outside the container)
   */
  up(event: MouseEvent): void {
    if (!this.terminal.engine.hasMouseTracking()) return;
    const button = MOUSE_BUTTONS[event.button];
    if (!button) return;
    const bit = 1 << event.button;
    if (this.bypassed & bit) {
      this.bypassed &= ~bit;
      return;
    }
    if (!(this.pressed & bit) && !this.isOverTerminal(event)) return;
    if (event.button >= 3) event.preventDefault();
    this.pressed &= ~bit;
    this.report(event, 'release', button);
  }

  /**
   * A move anywhere in the document: outside the terminal only while a button pressed in
   * it is held, so a drag past the edge keeps reporting (webtty)
   */
  move(event: MouseEvent): void {
    if (!this.terminal.engine.hasMouseTracking()) return;
    // No button held: a release outside the document never cleared the bitmask
    if (event.buttons === 0) {
      this.pressed = 0;
      this.bypassed = 0;
    }
    // A Shift drag is webtty's selection (webtty, ADR 051)
    if (this.bypassed !== 0) return;
    if (this.pressed === 0 && !this.isOverTerminal(event)) return;
    this.report(event, 'motion', motionButton(this.pressed));
  }

  /** Whether a mouse event is over the terminal (the container or what is in it). */
  private isOverTerminal(event: MouseEvent): boolean {
    return this.terminal.element.contains(event.target as Node | null);
  }

  private report(event: MouseEvent, action: MouseInput['action'], button: MouseButton | null) {
    const data = encodeMouse(this.terminal, {
      action,
      button,
      // Ghostty reports Shift (+4), Alt (+8) and Ctrl (+16), not Super. (webtty: upstream
      // sent Meta as +8 and dropped Alt.)
      mods: keyMods(event),
      clientX: event.clientX,
      clientY: event.clientY,
      anyButtonPressed: this.pressed !== 0,
    });
    if (data) this.send(data, true);
  }
}

const MOUSE_REPORT_DECODER = new TextDecoder('utf-8', { fatal: true });

/**
 * A mouse report as text for the PTY, or '' when it is not valid UTF-8. Input travels as
 * text frames that the server writes as UTF-8, so a report with raw bytes above 0x7f
 * (X10 format past column or row 95, X10 buttons 8/9) would reach the app as different
 * bytes; it is dropped instead (ADR 049). (webtty)
 */
export function mouseReportText(bytes: Uint8Array): string {
  try {
    return MOUSE_REPORT_DECODER.decode(bytes);
  } catch {
    return '';
  }
}

/**
 * The mouse encoder's geometry and a client position in it (ADR 049). Ghostty needs a
 * whole cell size, and webtty's CSS cell is fractional, so the units are device-pixel
 * cells: the cell is `cellPx` (the size Ghostty's size reports give, so SGR-pixels
 * positions agree with them), and CSS lengths are scaled by `cellPx` over the CSS cell.
 * The screen is the container `box`, so the padding around the grid is part of it and
 * Ghostty maps it to the nearest edge cell. The position is measured from the grid's
 * origin and then offset by the rounded padding, so rounding never moves a cell
 * boundary. (webtty)
 */
export function mouseSurface(
  clientX: number,
  clientY: number,
  grid: {
    left: number;
    top: number;
    cols: number;
    rows: number;
    cellWidth: number;
    cellHeight: number;
  },
  box: { left: number; top: number; right: number; bottom: number },
  cellPx: { width: number; height: number },
): { geometry: MouseGeometry; x: number; y: number } {
  const sx = cellPx.width / grid.cellWidth;
  const sy = cellPx.height / grid.cellHeight;
  const left = Math.max(0, Math.round((grid.left - box.left) * sx));
  const top = Math.max(0, Math.round((grid.top - box.top) * sy));
  const gridRight = grid.left + grid.cols * grid.cellWidth;
  const gridBottom = grid.top + grid.rows * grid.cellHeight;
  const right = Math.max(0, Math.round((box.right - gridRight) * sx));
  const bottom = Math.max(0, Math.round((box.bottom - gridBottom) * sy));
  return {
    geometry: {
      screenWidth: left + grid.cols * cellPx.width + right,
      screenHeight: top + grid.rows * cellPx.height + bottom,
      cellWidth: cellPx.width,
      cellHeight: cellPx.height,
      paddingTop: top,
      paddingRight: right,
      paddingBottom: bottom,
      paddingLeft: left,
    },
    x: (clientX - grid.left) * sx + left,
    y: (clientY - grid.top) * sy + top,
  };
}

/**
 * A mouse report at a client position, encoded by the engine's mouse encoder in the app's
 * tracking mode and format (`mouseSurface`, `mouseReportText`), or '' when the app does
 * not get one. (webtty: upstream encoded SGR or X10 itself, ADR 049)
 */
export function encodeMouse(terminal: TerminalContext, event: MouseEventReport): string {
  const { canvas, element, renderer, engine, cols, rows } = terminal;
  const metrics = renderer.getMetrics();
  const rect = canvas.getBoundingClientRect();
  const { geometry, x, y } = mouseSurface(
    event.clientX,
    event.clientY,
    {
      left: rect.left,
      // Viewport row 0 starts the scroll offset below the canvas top (ADR 043)
      top: rect.top + renderer.scrollOffset,
      cols,
      rows,
      cellWidth: metrics.width,
      cellHeight: metrics.height,
    },
    element.getBoundingClientRect(),
    cellDevicePixels(metrics),
  );
  engine.setMouseGeometry(geometry);
  const { clientX: _x, clientY: _y, ...input } = event;
  return mouseReportText(engine.encodeMouse({ ...input, x, y }));
}
