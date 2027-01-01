// webtty (ADR 079), not from upstream.
// The Blood engine's mouse reports (util + object): which mouse events the program asked
// for, and their bytes. pkg/vt's own encoder drops some events that Ghostty reports and
// counts pixels from 1, so the reports are made here, by Ghostty's rules.

import type { MouseButton, MouseGeometry, MouseInput } from '../engine/engine-types';
import { Mods } from '../engine/key-types';

/** What the program asked for: the tracking mode and the format, by their DEC mode numbers. */
export interface MouseProtocol {
  tracking: 0 | 9 | 1000 | 1002 | 1003;
  /** 0 is the format without a mode: a byte each for the button, the column and the row. */
  format: 0 | 1005 | 1006 | 1015 | 1016;
}

const BUTTON_CODES: Record<MouseButton, number> = {
  left: 0,
  middle: 1,
  right: 2,
  four: 64,
  five: 65,
  eight: 128,
  nine: 129,
};
const NO_BUTTON = 3;
const MOTION = 32;
/** The last column and row that fit in a byte each. */
const MAX_BYTE_CELL = 222;
const NOTHING = new Uint8Array(0);

function isReported(input: MouseInput, tracking: MouseProtocol['tracking']): boolean {
  const { action, button } = input;
  if (tracking === 0) return false;
  if (tracking === 9) {
    return action === 'press' && (button === 'left' || button === 'middle' || button === 'right');
  }
  if (tracking === 1002) return button !== null;
  return tracking === 1003 || action !== 'motion';
}

function buttonCode(input: MouseInput, { tracking, format }: MouseProtocol): number {
  const { action, button, mods } = input;
  const namesReleased = format === 1006 || format === 1016;
  let code =
    button === null || (action === 'release' && !namesReleased) ? NO_BUTTON : BUTTON_CODES[button];
  if (tracking !== 9) {
    if (mods & Mods.SHIFT) code += 4;
    if (mods & Mods.ALT) code += 8;
    if (mods & Mods.CTRL) code += 16;
  }
  return action === 'motion' ? code + MOTION : code;
}

/** Mouse reports, with motion inside one cell reported once. */
export class BloodMouse {
  private geometry: MouseGeometry | null = null;
  private lastCell = '';
  private lastProtocol = '';

  setMouseGeometry(geometry: MouseGeometry): void {
    this.geometry = geometry;
  }

  /** The report for `input`, or no bytes. */
  encodeMouse(input: MouseInput, protocol: MouseProtocol, cols: number, rows: number): Uint8Array {
    const g = this.geometry;
    const { tracking, format } = protocol;
    if (!g || !isReported(input, tracking)) return NOTHING;
    const outside =
      input.x < 0 || input.y < 0 || input.x > g.screenWidth || input.y > g.screenHeight;
    if (outside && input.action !== 'release') {
      if (tracking < 1002 || !input.anyButtonPressed) return NOTHING;
    }
    const x = input.x - g.paddingLeft;
    const y = input.y - g.paddingTop;
    const cellAt = (at: number, size: number, count: number) =>
      Math.max(0, Math.min(Math.floor(at / Math.max(1, size)), count - 1));
    const col = cellAt(x, g.cellWidth, cols);
    const row = cellAt(y, g.cellHeight, rows);
    const key = `${col},${row}`;
    const proto = `${tracking},${format}`;
    const moved = key !== this.lastCell || proto !== this.lastProtocol;
    if (input.action === 'motion' && format !== 1016 && !moved) return NOTHING;
    this.lastCell = key;
    this.lastProtocol = proto;

    const code = buttonCode(input, protocol);
    const end = input.action === 'release' ? 'm' : 'M';
    const encode = (text: string) => new TextEncoder().encode(text);
    if (format === 1006) return encode(`\x1b[<${code};${col + 1};${row + 1}${end}`);
    if (format === 1016) return encode(`\x1b[<${code};${Math.trunc(x)};${Math.trunc(y)}${end}`);
    if (format === 1015) return encode(`\x1b[${code + 32};${col + 1};${row + 1}M`);
    if (format === 1005) {
      return encode(`\x1b[M${String.fromCodePoint(code + 32, col + 33, row + 33)}`);
    }
    if (col > MAX_BYTE_CELL || row > MAX_BYTE_CELL) return NOTHING;
    return Uint8Array.of(0x1b, 0x5b, 0x4d, code + 32, col + 33, row + 33);
  }
}
