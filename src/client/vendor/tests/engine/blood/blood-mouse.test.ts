import { describe, expect, test } from 'bun:test';
import { BloodMouse, type MouseProtocol } from '../../../ghostty-web/engine/blood/blood-mouse';
import type { MouseInput } from '../../../ghostty-web/engine/engine-types';
import { loadBlood, loadGhostty } from '../../support/wasm';

const GEOMETRY = {
  screenWidth: 2410,
  screenHeight: 170,
  cellWidth: 8,
  cellHeight: 16,
  paddingTop: 5,
  paddingRight: 5,
  paddingBottom: 5,
  paddingLeft: 5,
};
const MOVE: MouseInput = {
  action: 'motion',
  button: 'left',
  mods: 0,
  x: 20,
  y: 40,
  anyButtonPressed: true,
};

describe('mouse reports', () => {
  test('are the bytes of Ghostty for every mode, button, modifier and place', async () => {
    const reports = [loadBlood(), loadGhostty()].map(async (loading) => {
      const term = (await loading).createTerminal(300, 10);
      const all: string[] = [];
      for (const tracking of [0, 9, 1000, 1002, 1003]) {
        for (const format of [0, 1005, 1006, 1015, 1016]) {
          term.write(`\x1b[?${tracking}h\x1b[?${format}h`);
          term.setMouseGeometry(GEOMETRY);
          for (const button of ['left', 'middle', 'right', 'four', 'nine', null] as const) {
            for (const action of ['press', 'motion', 'release'] as const) {
              for (const mods of [0, 1, 2, 4, 7]) {
                for (const [x, y] of [
                  [0, 0],
                  [20, 40],
                  [2300, 90],
                  [-3, 20],
                  [9999, 9999],
                ]) {
                  const input = { action, button, mods, x, y, anyButtonPressed: button !== null };
                  const bytes = new TextDecoder('latin1').decode(term.encodeMouse(input));
                  const where = `${tracking}/${format} ${button} ${action} ${mods} ${x},${y}`;
                  all.push(`${where} ${JSON.stringify(bytes)}`);
                }
              }
            }
          }
          term.write(`\x1b[?${format}l\x1b[?${tracking}l`);
        }
      }
      return all;
    });
    const [blood, ghostty] = await Promise.all(reports);
    expect(blood).toEqual(ghostty);
  });
});

describe('BloodMouse', () => {
  const encode = (mouse: BloodMouse, input: MouseInput, format: MouseProtocol['format'] = 1006) =>
    new TextDecoder().decode(mouse.encodeMouse(input, { tracking: 1002, format }, 300, 10));

  test('reports nothing before it knows the geometry', () => {
    expect(encode(new BloodMouse(), MOVE)).toBe('');
  });

  test('reports motion inside one cell once, but every pixel in the pixel format', () => {
    const mouse = new BloodMouse();
    mouse.setMouseGeometry(GEOMETRY);
    expect(encode(mouse, MOVE)).toBe('\x1b[<32;2;3M');
    expect(encode(mouse, { ...MOVE, x: 19 })).toBe('');
    expect(encode(mouse, { ...MOVE, x: 30 })).toBe('\x1b[<32;4;3M');
    expect(encode(mouse, MOVE, 1016)).toBe('\x1b[<32;15;35M');
    expect(encode(mouse, { ...MOVE, x: 21 }, 1016)).toBe('\x1b[<32;16;35M');
  });
});
