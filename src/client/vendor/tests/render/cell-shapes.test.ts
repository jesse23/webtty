import { describe, expect, test } from 'bun:test';
import { drawCellShape, isCellShape } from '../../ghostty-web/render/cell-shapes';
import { rasterCanvas } from '../support/raster-canvas';
import {
  COLS,
  ROWS,
  rasterRenderer,
  scrollbackOf,
  writtenTerminal,
} from '../support/renderer-harness';

const RATIOS = [1, 2, 3];
const range = (from: number, to: number) =>
  Array.from({ length: to - from + 1 }, (_, i) => from + i);
const POWERLINE = range(0xe0b0, 0xe0bf);
const BLOCKS = range(0x2580, 0x259f);

/** The pixels of `codepoint` in a cell of `width` by `height`, with a margin of 4 units. */
function drawn(codepoint: number, width: number, height: number, ratio: number) {
  const { canvas, pixels } = rasterCanvas();
  canvas.width = (width + 8) * ratio;
  canvas.height = (height + 8) * ratio;
  const ctx = canvas.getContext('2d') as CanvasRenderingContext2D;
  ctx.scale(ratio, ratio);
  ctx.fillStyle = 'red';
  drawCellShape(ctx, codepoint, 4, 4, width, height, ratio);
  expect(ctx.globalAlpha).toBe(1);
  const at = (x: number, y: number) => pixels()[(y + 4 * ratio) * canvas.width + x + 4 * ratio];
  const cell = range(0, height * ratio - 1).map((y) =>
    range(0, width * ratio - 1)
      .map((x) => (at(x, y) ? '#' : '.'))
      .join(''),
  );
  const inked = pixels().filter(Boolean);
  const inside = cell.join('').replaceAll('.', '').length;
  return { cell, inside, outside: inked.length - inside, colour: inked[0] };
}

describe('the characters drawn as shapes', () => {
  test('are the Powerline symbols and the block elements, and no others', () => {
    const shapes = range(0x20, 0xffff).filter(isCellShape);
    expect(shapes).toEqual([...BLOCKS, ...POWERLINE]);
  });

  test.each(RATIOS)('draw something in their cell and nothing outside it, at ratio %i', (ratio) => {
    for (const [width, height] of [
      [9, 12],
      [7, 15],
      [4, 7],
    ]) {
      for (const codepoint of [...POWERLINE, ...BLOCKS]) {
        const { inside, outside } = drawn(codepoint, width, height, ratio);
        expect({ codepoint, outside }).toEqual({ codepoint, outside: 0 });
        expect(inside).toBeGreaterThan(0);
      }
    }
  });
});

describe('the Powerline symbols', () => {
  const column = (cell: string[], x: number) => cell.map((row) => row.at(x)).join('');

  test.each(RATIOS)('the filled ones cover the whole side they join, at ratio %i', (ratio) => {
    const full = '#'.repeat(12 * ratio);
    // The outermost pixel of a curve or a corner may be empty: only its middle is looked at
    const joins = (side: string) => side.slice(1, -1) === full.slice(1, -1);
    for (const left of [0xe0b0, 0xe0b4, 0xe0b8, 0xe0bc]) {
      expect(joins(column(drawn(left, 9, 12, ratio).cell, 0))).toBe(true);
    }
    for (const right of [0xe0b2, 0xe0b6, 0xe0ba, 0xe0be]) {
      expect(joins(column(drawn(right, 9, 12, ratio).cell, -1))).toBe(true);
    }
  });

  test('the left ones mirror the right ones', () => {
    const mirror = (cell: string[]) => cell.map((row) => [...row].reverse().join(''));
    for (const [right, left] of [
      [0xe0b0, 0xe0b2],
      [0xe0b1, 0xe0b3],
      [0xe0b4, 0xe0b6],
      [0xe0b5, 0xe0b7],
      [0xe0b8, 0xe0ba],
      [0xe0b9, 0xe0bb],
      [0xe0bc, 0xe0be],
      [0xe0bf, 0xe0bd],
    ]) {
      // A size at which no edge runs through the middle of a pixel
      expect(mirror(drawn(left, 7, 16, 1).cell)).toEqual(drawn(right, 7, 16, 1).cell);
    }
  });

  test('the thin ones are a line along the edge of the filled ones', () => {
    for (const [thin, filled] of [
      [0xe0b1, 0xe0b0],
      [0xe0b5, 0xe0b4],
    ]) {
      const line = drawn(thin, 9, 12, 3);
      const whole = drawn(filled, 9, 12, 3);
      expect(line.inside).toBeLessThan(whole.inside / 2);
      line.cell.forEach((row, y) => {
        expect(row.lastIndexOf('#')).toBe(whole.cell[y].lastIndexOf('#'));
      });
    }
  });
});

describe('the block elements', () => {
  test.each([
    ['▀', ['####', '####', '....', '....']],
    ['▄', ['....', '....', '####', '####']],
    ['▂', ['....', '....', '....', '####']],
    ['█', ['####', '####', '####', '####']],
    ['▌', ['##..', '##..', '##..', '##..']],
    ['▎', ['#...', '#...', '#...', '#...']],
    ['▐', ['..##', '..##', '..##', '..##']],
    ['▖', ['....', '....', '##..', '##..']],
    ['▗', ['....', '....', '..##', '..##']],
    ['▘', ['##..', '##..', '....', '....']],
    ['▙', ['##..', '##..', '####', '####']],
    ['▚', ['##..', '##..', '..##', '..##']],
    ['▛', ['####', '####', '##..', '##..']],
    ['▜', ['####', '####', '..##', '..##']],
    ['▝', ['..##', '..##', '....', '....']],
    ['▞', ['..##', '..##', '##..', '##..']],
    ['▟', ['..##', '..##', '####', '####']],
  ])('%s', (char, expected) => {
    expect(drawn(char.charCodeAt(0), 4, 4, 1).cell).toEqual(expected);
  });

  test('the thinnest lie on their side of the cell', () => {
    expect(drawn(0x2594, 8, 8, 1).cell).toEqual(['########', ...Array(7).fill('........')]);
    expect(drawn(0x2581, 8, 8, 1).cell).toEqual([...Array(7).fill('........'), '########']);
    expect(drawn(0x2595, 8, 8, 1).cell).toEqual(Array(8).fill('.......#'));
    expect(drawn(0x258f, 8, 8, 1).cell).toEqual(Array(8).fill('#.......'));
  });

  test.each([
    ['░', 0.25],
    ['▒', 0.5],
    ['▓', 0.75],
  ])('%s is the colour at %d', (char, alpha) => {
    const { inside, colour } = drawn(char.charCodeAt(0), 4, 4, 1);
    expect(inside).toBe(16);
    expect(colour).toBe(`red@${alpha}`);
  });
});

describe('a bar with a symbol at each end', () => {
  const COLOUR = 'rgb(0, 95, 215)';

  /** A screen of bars on its rows, whose font draws the symbols higher than the cell. */
  async function bars(ends: [number, number], style = '') {
    const { term } = await writtenTerminal();
    const [left, right] = ends.map((end) => String.fromCodePoint(end));
    const ink = `${style}\x1b[38;2;0;95;215m`;
    const bar = `${ink}${left}\x1b[48;2;0;95;215m   \x1b[0m${ink}${right}\x1b[0m`;
    term.write(`\x1b[?25l\x1b[2J\x1b[2;1H${bar}\x1b[${ROWS};1H${bar}`);
    return term;
  }

  /** The first and last pixel line of the colour in pixel column `x` of `rows` lines. */
  function edges(pixels: string[], width: number, x: number, from: number, to: number) {
    const lines = range(from, to).filter((y) => pixels[y * width + x]?.startsWith(COLOUR));
    return [Math.min(...lines), Math.max(...lines)];
  }

  test.each(
    RATIOS.flatMap((ratio) => [
      [ratio, 'half blocks', [0x2590, 0x258c]] as const,
      [ratio, 'full blocks', [0x2588, 0x2588]] as const,
      [ratio, 'rounded', [0xe0b6, 0xe0b4]] as const,
      [ratio, 'arrows', [0xe0b2, 0xe0b0]] as const,
    ]),
  )('at ratio %i, %s: the top and bottom edge are the bar’s', async (ratio, _name, ends) => {
    const term = await bars([...ends]);
    const t = rasterRenderer(ratio);
    t.r.render(term, true, 0, scrollbackOf(term));
    const pixels = t.shown();
    const width = COLS * 8 * ratio;
    for (const row of [1, ROWS - 1]) {
      // Half a row more on each side, to see what stands out of the row
      const from = Math.floor((row - 0.5) * 15 * ratio);
      const to = Math.floor((row + 1.5) * 15 * ratio);
      const at = (x: number) => edges(pixels, width, x, from, to);
      const bar = at(2 * 8 * ratio);
      expect(bar).toEqual([row * 15 * ratio, (row + 1) * 15 * ratio - 1]);
      // The pixel columns that touch the bar; a slope leaves the corner pixels' middle out
      for (const [top, bottom] of [at(8 * ratio - 1), at(4 * 8 * ratio)]) {
        expect(top).toBeGreaterThanOrEqual(bar[0]);
        expect(top).toBeLessThanOrEqual(bar[0] + 1);
        expect(bottom).toBeLessThanOrEqual(bar[1]);
        expect(bottom).toBeGreaterThanOrEqual(bar[1] - 1);
      }
    }
    term.free();
  });

  test('the visible area says that the last row holds one, also after a scroll', async () => {
    const term = await bars([0xe0b6, 0xe0b4]);
    const t = rasterRenderer(1);
    const frame = () => {
      t.r.render(term, false, 0, scrollbackOf(term));
      return t.r.visibleArea.endsInRow;
    };
    expect(frame()).toBe(true);
    term.write('\r\nplain');
    expect(frame()).toBe(false);
    term.free();
  });

  test('faint and inverse reach the shapes', async () => {
    const term = await bars([0x2588, 0x2588], '\x1b[2m');
    const t = rasterRenderer(1);
    t.r.render(term, true, 0, scrollbackOf(term));
    expect(t.shown()[15 * COLS * 8]).toBe(`${COLOUR}@0.5`);
    term.write('\x1b[2;1H\x1b[7;48;2;0;95;215m█\x1b[0m');
    t.r.render(term, true, 0, scrollbackOf(term));
    expect(t.shown()[15 * COLS * 8]).toBe(COLOUR);
    term.free();
  });
});
