import { afterEach, describe, expect, test } from 'bun:test';
import { openTerminal, type TerminalHarness } from '../test-support/terminal-harness';

// What Terminal passes between its parts, each through a whole terminal on the real engine:
// the input's modes and positions, the view, the selection, the links, the size reports and
// the frames. A part's own rules have their tests beside it; a wire cut here leaves those green.

let h: TerminalHarness | undefined;

/** Opens the terminal this test uses; afterEach closes it. Cells are 8 x 15 px. */
async function open(options: Parameters<typeof openTerminal>[0] = {}): Promise<TerminalHarness> {
  h = await openTerminal(options);
  return h;
}

afterEach(() => {
  h?.close();
  h = undefined;
});

const NO_MODS = { shiftKey: false, altKey: false, ctrlKey: false, metaKey: false };
const event = (fields: object) =>
  ({ ...NO_MODS, preventDefault: () => {}, stopPropagation: () => {}, ...fields }) as never;

/** Logs the arguments of every frame drawn from now on. */
function frames({ term }: TerminalHarness) {
  const renderer = term.renderer;
  const render = renderer.render.bind(renderer);
  const drawn: Parameters<typeof render>[] = [];
  renderer.render = (...args) => {
    drawn.push(args);
    render(...args);
  };
  return drawn;
}

/** What a Ctrl+click at a client position opens. */
async function opened({ win, container }: TerminalHarness, clientX: number, clientY: number) {
  const urls: string[] = [];
  Object.assign(win, { open: (url: string) => urls.push(url) });
  container.dispatch(event({ type: 'click', detail: 1, clientX, clientY, ctrlKey: true }));
  await new Promise((resolve) => setTimeout(resolve, 0));
  return urls;
}

/** A double click at a position on the terminal's canvas. */
function doubleClick({ canvas }: TerminalHarness, offsetX: number, offsetY: number): void {
  canvas.dispatch(event({ type: 'click', detail: 2, offsetX, offsetY, button: 0 }));
}

describe('Terminal wires its input', () => {
  test('the arrow keys follow the cursor mode the app set', async () => {
    const { term, container, sent } = await open();
    const up = event({ type: 'keydown', key: 'ArrowUp', code: 'ArrowUp', keyCode: 38 });
    container.dispatch(up);
    term.write('\x1b[?1h');
    container.dispatch(up);
    expect(sent).toEqual(['\x1b[A', '\x1bOA']);
  });

  test('a press with a part of a row scrolled names the row the pointer is on', async () => {
    const { term, container, sent, clock } = await open();
    term.write('x\r\n'.repeat(20));
    term.renderer.setScrollOffset(6);
    clock.frame();
    term.write('\x1b[?1000h\x1b[?1006h');
    // With 6 px of the row above in view, row 1 begins at 21
    container.dispatch(
      event({ type: 'mousedown', button: 0, buttons: 1, clientX: 1, clientY: 18 }),
    );
    expect(sent).toEqual(['\x1b[<0;1;1M']);
  });

  test('the next scroll tick waits until the update the app answers with has ended (ADR 069)', async () => {
    const { term, container, sent, clock } = await open();
    term.write('\x1b[?1000h\x1b[?1006h');
    const wheel = event({ type: 'wheel', deltaY: 3, deltaMode: 1, clientX: 10, clientY: 10 });
    container.dispatch(wheel);
    container.dispatch(wheel);
    term.write('\x1b[?2026hhalf');
    clock.frame();
    expect(sent).toHaveLength(1);
    term.write('\x1b[?2026l');
    clock.frame();
    expect(sent).toHaveLength(2);
  });

  test('a right-click set to paste asks the embedder for it', async () => {
    const { term, container } = await open({ rightClickBehavior: 'paste' });
    let asked = 0;
    term.onPasteRequest(() => asked++);
    container.dispatch(event({ type: 'contextmenu', button: 2 }));
    expect(asked).toBe(1);
  });

  test('a press on the scrollbar scrolls, and a move drags its thumb', async () => {
    const { term, container } = await open();
    term.write('x\r\n'.repeat(200));
    const stop = { stopImmediatePropagation: () => {} };
    // The canvas is 800 x 400 px: the top of the track, then the thumb there
    container.dispatch(event({ type: 'mousedown', clientX: 794, clientY: 4, ...stop }));
    expect(term.viewportY).toBe(term.engine.getScrollbackLength());
    container.dispatch(event({ type: 'mousedown', clientX: 794, clientY: 6, ...stop }));
    container.dispatch(event({ type: 'mousemove', clientX: 794, clientY: 200 }));
    expect(term.viewportY).toBeGreaterThan(0);
    expect(term.viewportY).toBeLessThan(term.engine.getScrollbackLength());
  });
});

describe('Terminal keeps the input textarea on the cursor', () => {
  test('a frame moves it onto the cursor cell', async () => {
    const { term, doc, clock } = await open();
    term.write('abc\r\nde');
    clock.frame();
    const { left, top, height } = doc.created.find((e) => e.tagName === 'textarea')?.style ?? {};
    expect([left, top, height]).toEqual(['16px', '15px', '15px']);
  });

  test('in a scrolled view it goes down with the cursor', async () => {
    const { term } = await open();
    term.write('x\r\n'.repeat(20));
    term.write('\x1b[2;1H');
    term.scrollLines(-2);
    expect(term.getCursorCellOffset()).toEqual({ left: 0, top: 3 * 15 });
  });
});

describe('Terminal wires its selection', () => {
  test('a selection is drawn: its rows are painted again', async () => {
    const harness = await open({ copyOnSelect: false });
    const { term, clock } = harness;
    term.write('hello world');
    clock.frame();
    clock.frame();
    const before = term.renderer.visibleArea.version;
    doubleClick(harness, 4, 4);
    clock.frame();
    expect(term.renderer.visibleArea.version).toBeGreaterThan(before);
  });

  test('a double click with a part of a row scrolled selects the word under the pointer', async () => {
    const harness = await open({ copyOnSelect: false });
    const { term, clock } = harness;
    term.write(`${'zero\r\n'.repeat(9)}one\r\ntwo\r\nthree\r\nfour\r\nfive`);
    term.renderer.setScrollOffset(6);
    clock.frame();
    // Row 1 begins at 15 + 6 px
    doubleClick(harness, 4, 18);
    expect(term.getSelection()).toBe('one');
  });

  test('a font change clears it: its pixels are stale', async () => {
    const harness = await open({ copyOnSelect: false });
    harness.term.write('hello world');
    doubleClick(harness, 4, 4);
    expect(harness.term.getSelection()).toBe('hello');
    harness.term.setFontSize(22);
    expect(harness.term.getSelection()).toBe('');
  });

  test('a double click copies the word it selects', async () => {
    const harness = await open();
    harness.term.write('hello world');
    doubleClick(harness, 4, 4);
    expect(harness.doc.copied).toEqual(['hello']);
  });

  test('a right-click selects the same text in the textarea, for the menu of the browser', async () => {
    const harness = await open({ copyOnSelect: false });
    harness.term.write('hello world');
    doubleClick(harness, 4, 4);
    harness.container.dispatch(event({ type: 'contextmenu', button: 2, clientX: 4, clientY: 4 }));
    const textarea = harness.doc.created.find((e) => e.tagName === 'textarea');
    expect([textarea?.value, textarea?.selected]).toEqual(['hello', [0, 5]]);
    expect(harness.doc.activeElement).toBe(textarea ?? null);
  });
});

describe('Terminal wires its links', () => {
  test('in a scrolled view the link under the pointer is the one that opens', async () => {
    const harness = await open({ cols: 60 });
    for (let i = 0; i < 20; i++) harness.term.write(`https://row${i}.example\r\n`);
    // 21 rows, 5 in view: three lines back the top row is row 13
    harness.term.scrollLines(-3);
    expect(await opened(harness, 20, 4)).toEqual(['https://row13.example']);
  });

  test('a link of the app wins over a URL in the same text', async () => {
    const harness = await open({ cols: 60 });
    harness.term.write(
      '\x1b]8;;https://real.example/\x1b\\https://shown.example\x1b]8;;\x1b\\ https://two.example',
    );
    expect(await opened(harness, 20, 4)).toEqual(['https://real.example/']);
    expect(await opened(harness, 8 * 25, 4)).toEqual(['https://two.example']);
  });

  test('output over a link: the click opens what is there now', async () => {
    const harness = await open({ cols: 60 });
    for (const url of ['https://first.example', 'https://other.example']) {
      harness.term.write(`\x1b[H${url}`);
      expect(await opened(harness, 20, 4)).toEqual([url]);
    }
  });

  test('in a scrolled view the underline is in the row under the pointer', async () => {
    const { term, container } = await open({ cols: 60 });
    for (let i = 0; i < 20; i++) term.write(`https://row${i}.example\r\n`);
    term.scrollLines(-3);
    const rows: unknown[] = [];
    term.renderer.setHoveredLinkRange = (range) => void rows.push(range?.startRow);
    container.dispatch(event({ type: 'mousemove', clientX: 20, clientY: 20 }));
    await new Promise((resolve) => setTimeout(resolve, 0));
    expect(rows).toEqual([1]);
  });
});

describe('Terminal reports its size in pixels (ADR 042)', () => {
  test('after a reset a size question is answered with them', async () => {
    const { term, sent } = await open();
    term.reset();
    term.write('\x1b[14t');
    expect(sent).toEqual(['\x1b[4;75;160t']);
  });

  test('a resize with a new cell size in pixels is one report', async () => {
    const { term, sent, win } = await open();
    term.write('\x1b[?2048h');
    sent.length = 0;
    Object.assign(win, { devicePixelRatio: 2 });
    term.resize(30, 8);
    term.syncCellPixelSize();
    expect(sent).toEqual(['\x1b[48;8;30;240;480t']);
    expect([term.cols, term.rows]).toEqual([30, 8]);
  });

  test('new pixels on the same grid are reported at once', async () => {
    const { term, sent, win } = await open();
    term.write('\x1b[?2048h');
    sent.length = 0;
    Object.assign(win, { devicePixelRatio: 2 });
    term.syncCellPixelSize();
    expect(sent).toEqual(['\x1b[48;5;20;150;320t']);
  });
});

describe('Terminal draws its frames', () => {
  test('for the scrolled view', async () => {
    const harness = await open();
    harness.term.write('x\r\n'.repeat(20));
    const drawn = frames(harness);
    harness.term.scrollLines(-2);
    harness.clock.frame();
    expect(drawn.at(-1)?.[2]).toBe(2);
  });

  test('at once after a font change, before the browser shows the blank canvas', async () => {
    const harness = await open();
    const drawn = frames(harness);
    harness.term.setFontSize(22);
    expect(drawn.map(([, all]) => all)).toEqual([true]);
  });

  test('with the scrollbar at its current opacity on a resize (ADR 043)', async () => {
    const harness = await open();
    harness.term.write('x\r\n'.repeat(20));
    // A second scroll while it fades in shows it at once
    harness.term.scrollLines(-2);
    harness.term.scrollLines(-2);
    const drawn = frames(harness);
    harness.term.resize(30, 8);
    expect(drawn[0]?.[3]).toBe(1);
  });

  test('every one on repaint(), at the current view and without the scrollbar', async () => {
    const harness = await open();
    const { term } = harness;
    term.write('x\r\n'.repeat(20));
    term.scrollLines(-3);
    const drawn = frames(harness);
    term.repaint();
    expect(drawn).toEqual([[term.engine, true, 3, 0]]);
  });

  test('on and on after a resize', async () => {
    const { term, clock } = await open();
    term.resize(30, 8);
    let count = 0;
    term.attachBeforeRender(() => count++);
    clock.frame();
    clock.frame();
    expect(count).toBe(2);
  });

  test('but not at the end of an update that began after a reset (ADR 067)', async () => {
    const harness = await open();
    const { term, clock } = harness;
    term.write('\x1b[?2026h');
    clock.frame();
    term.reset();
    const drawn = frames(harness);
    // The held frame waited for an end: the new engine's first update must not paint on its own
    term.write('\x1b[?2026hhalf\x1b[?2026l');
    expect(drawn).toEqual([]);
  });
});
