import { beforeAll, describe, expect, test } from 'bun:test';
import type { TerminalEngine } from '../../engine/engine-types';
import { AppColors } from '../../terminal/render/app-colors';
import { DEFAULT_THEME } from '../../terminal/render/default-theme';
import type { IRenderable, PaintSettings } from '../../terminal/render/renderable';
import type { CanvasRenderer, RendererOptions } from '../../terminal/renderer';
import { COLS, ROWS, rasterRenderer, scrollbackOf } from '../support/renderer-harness';
import { loadEngine } from '../support/wasm';

// The default colours an app changes (ADR 073), in the theme the painters share and in the
// pixels a renderer leaves, over the real wasm.

const NONE = { foreground: null, background: null, cursor: null };

function settings(theme = {}): PaintSettings {
  return {
    fontSize: 15,
    fontFamily: 'monospace',
    metrics: { width: 8, height: 15, baseline: 11 },
    theme: { ...DEFAULT_THEME, ...theme },
    devicePixelRatio: 1,
  };
}

describe('AppColors', () => {
  test('puts the overrides in the theme and takes them out again', () => {
    const s = settings();
    const configured = s.theme;
    const colors = new AppColors(s);
    expect(colors.follow({ foreground: 0x010203, background: 0x0a, cursor: 0xffffff })).toBe(true);
    expect(s.theme).toEqual({
      ...configured,
      foreground: '#010203',
      background: '#00000a',
      cursor: '#ffffff',
      cursorAccent: '#00000a',
    });
    expect(s.unfilledBackground).toBe(0x0a);
    expect(colors.current.background).toBe('#00000a');
    expect(colors.follow({ ...NONE })).toBe(true);
    expect(s.theme).toEqual(configured);
    expect(s.unfilledBackground).toBeUndefined();
    expect(colors.current.background).toBeUndefined();
  });

  test('changes nothing for the same object, equal values or a buffer without overrides', () => {
    const s = settings();
    const { theme } = s;
    const colors = new AppColors(s);
    expect([colors.follow(undefined), colors.follow({ ...NONE })]).toEqual([false, false]);
    expect(s.theme).toBe(theme);
    const set = { ...NONE, cursor: 1 };
    expect([colors.follow(set), colors.follow(set), colors.follow({ ...set })]).toEqual([
      true,
      false,
      false,
    ]);
  });

  test('a configured cursorAccent stays; a cursor colour alone keeps the theme accent', () => {
    const given = { cursorAccent: '#ff0000' };
    const own = settings(given);
    new AppColors(own, given).follow({ ...NONE, background: 0x112233 });
    expect(own.theme.cursorAccent).toBe('#ff0000');
    const cursorOnly = settings();
    new AppColors(cursorOnly).follow({ ...NONE, cursor: 0x112233 });
    expect(cursorOnly.theme.cursorAccent).toBe(DEFAULT_THEME.cursorAccent);
  });

  test('onChange fires once per change, until disposed', () => {
    const colors = new AppColors(settings());
    const fired: (string | undefined)[] = [];
    colors.onChange(({ background }) => fired.push(background));
    const set = { ...NONE, background: 0x112233 };
    colors.follow(set);
    colors.follow(set);
    colors.follow(NONE);
    expect(fired).toEqual(['#112233', undefined]);
    colors.dispose();
    colors.follow(set);
    expect(fired).toHaveLength(2);
  });
});

describe('the canvas follows the app colours', () => {
  let loaded: TerminalEngine;
  beforeAll(async () => {
    loaded = await loadEngine();
  });

  const THEME = { background: '#1f2021', foreground: '#cccccc', cursor: '#fefefe' };
  const CONFIG = { bgColor: 0x1f2021, fgColor: 0xcccccc, cursorColor: 0xfefefe };

  /** A terminal with scrollback, drawn by a live renderer with `theme`. */
  function live(options: RendererOptions = { theme: THEME }) {
    const term = loaded.createTerminal(COLS, ROWS, CONFIG);
    for (let i = 0; i < 20; i++) term.write(`line ${i} \x1b[41mred\x1b[0m g\r\n`);
    const provider = scrollbackOf(term);
    const t = rasterRenderer(1, options);
    const frame = (view = 0) => {
      t.drawn.length = 0;
      t.r.render(term, false, view, provider, 0);
      return t.shown();
    };
    /** What a new renderer paints of the same terminal, its theme made of `theme`. */
    const fresh = (theme: Record<string, string>, view = 0) => {
      const other = rasterRenderer(1, { theme: { ...THEME, ...theme } });
      const plain: IRenderable = Object.create(term, { getColorOverrides: { value: undefined } });
      other.r.render(plain, true, view, provider, 0);
      return other.shown();
    };
    return { ...t, term, frame, fresh };
  }

  /** A selection of the first five cells. */
  const SELECTED = {
    hasSelection: () => true,
    getSelectionRange: () => ({ startCol: 0, startRow: 0, endCol: 4, endRow: 0 }),
  } as unknown as Parameters<CanvasRenderer['setSelectionManager']>[0];

  /** The distinct pixels, with `rgb(r, g, b)` cell fills written as the theme's hex. */
  const hex = (pixels: string[]) =>
    pixels.map((p) =>
      p.replace(
        /^rgb\((\d+), (\d+), (\d+)\)/,
        (_m, ...c) =>
          `#${c
            .slice(0, 3)
            .map((n: string) => Number(n).toString(16).padStart(2, '0'))
            .join('')}`,
      ),
    );

  test('without an app colour the pixels are those of the static theme, and idle frames draw nothing', () => {
    const t = live();
    expect(t.frame()).toEqual(t.fresh({}));
    t.term.write('more\x1b[?1049h\x1b[?1049l');
    expect(t.frame()).toEqual(t.fresh({}));
    const version = t.r.visibleArea.version;
    t.frame();
    expect(t.r.visibleArea.version).toBe(version);
    expect(t.r.appColors.current).toEqual({});
  });

  test('OSC 11 repaints every row once, in and out of the scrollback; OSC 111 brings back the theme', () => {
    const t = live();
    const before = t.frame();
    t.term.write('\x1b]11;#112233\x07');
    const themed = { background: '#112233', cursorAccent: '#112233' };
    expect(hex(t.frame())).toEqual(hex(t.fresh(themed)));
    expect(t.drawn.length).toBeGreaterThanOrEqual(ROWS);
    t.frame();
    expect(t.drawn).toEqual([]);
    expect(hex(t.frame(5))).toEqual(hex(t.fresh(themed, 5)));
    expect(new Set(t.frame(5))).not.toContain('#1f2021');
    t.term.write('\x1b]111\x07');
    expect(t.frame()).toEqual(before);
  });

  test('OSC 12 alone repaints the cursor in its colour, and OSC 112 restores it', () => {
    const t = live();
    const before = t.frame();
    expect(before).toContain('#fefefe');
    t.term.write('\x1b]12;#ab00cd\x07');
    const pixels = t.frame();
    expect(pixels).toContain('#ab00cd');
    expect(pixels).not.toContain('#fefefe');
    t.term.write('\x1b]112\x07');
    expect(t.frame()).toEqual(before);
  });

  test('reverse screen paints the foreground as background and fills an inverse black cell', () => {
    const t = live();
    const before = t.frame();
    t.term.write('\x1b[?5h');
    expect(t.frame().filter((p) => p === '#cccccc').length).toBeGreaterThan(before.length / 2);
    t.term.write('\x1b[H\x1b[48;2;0;0;0m \x1b[0m\x1b[5;1H');
    expect(t.frame()[0]).toBe('rgb(0, 0, 0)');
    t.term.write('\x1b[?5l');
    // Black is the background of no app now, so it shows the theme's again
    expect(t.frame()[0]).toBe('#1f2021');
  });

  test('clear and resize fill with the colour in force, and a new engine goes back to the theme', () => {
    const t = live();
    t.term.write('\x1b]11;#112233\x07');
    t.frame();
    t.r.clear();
    expect(new Set(t.shown())).toEqual(new Set(['#112233']));
    t.r.resize(COLS, ROWS);
    expect(new Set(t.shown())).toEqual(new Set(['#112233']));
    const next = loaded.createTerminal(COLS, ROWS, CONFIG);
    t.r.render(next, false, 0, scrollbackOf(next), 0);
    expect(t.shown()).not.toContain('#112233');
    expect(t.r.appColors.current.background).toBeUndefined();
  });

  test('a new theme repaints every row as a new renderer would, the app colours over it (ADR 078)', () => {
    const t = live();
    t.frame();
    const light = { background: '#f3f3f4', foreground: '#2a2a2c', cursor: '#ca437e' };
    const engine = { bgColor: 0xf3f3f4, fgColor: 0x2a2a2c, cursorColor: 0xca437e };
    let padding: (string | undefined)[] = [];
    t.r.appColors.onChange(({ background }) => padding.push(background));
    t.r.appColors.setTheme(light, 0xf3f3f4);
    t.term.setColors(engine);
    expect(padding).toEqual([]);
    expect(hex(t.frame())).toEqual(hex(t.fresh(light)));
    expect(hex(t.frame(5))).toEqual(hex(t.fresh(light, 5)));
    expect(padding).toEqual([undefined]);
    t.frame();
    t.frame();
    expect(t.drawn).toEqual([]);
    padding = [];
    t.term.write('\x1b]11;#112233\x07');
    t.frame();
    t.r.appColors.setTheme(THEME);
    t.term.setColors(CONFIG);
    expect(hex(t.frame())).toEqual(
      hex(t.fresh({ background: '#112233', cursorAccent: '#112233' })),
    );
    expect(padding).toEqual(['#112233', '#112233']);
  });

  test('a theme that changes only the selection colour repaints the selection (ADR 078)', () => {
    const t = live();
    t.r.setSelectionManager(SELECTED);
    t.frame();
    t.r.appColors.setTheme({ ...THEME, selectionBackground: '#123456' });
    expect(t.frame()[4 * 8]).toBe('#123456');
  });

  test('a black cell is black on a theme whose background is left unfilled instead (ADR 078)', () => {
    const t = live({ theme: THEME, unfilledBackground: 0x1f2021 });
    t.term.write('\x1b[H\x1b[48;2;0;0;0m \x1b[0m\x1b[5;1H');
    expect(t.frame()[0]).toBe('rgb(0, 0, 0)');
    t.term.write('\x1b]11;#112233\x07\x1b]111\x07');
    expect(t.frame()[0]).toBe('rgb(0, 0, 0)');
  });

  test('selection and find colours stay the theme colours', () => {
    const t = live();
    t.frame();
    t.r.setSelectionManager(SELECTED);
    t.term.write('\x1b]10;#010203\x07\x1b]11;#112233\x07');
    const pixels = t.frame();
    expect(pixels[0].startsWith(DEFAULT_THEME.selectionForeground)).toBe(true);
    expect(pixels[4 * 8]).toBe(DEFAULT_THEME.selectionBackground);
  });
});
