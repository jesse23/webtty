import { afterEach, beforeAll, beforeEach, describe, expect, test } from 'bun:test';
import type { GhosttyTerminal } from '../../../vendor/ghostty-web';
import { loadGhostty } from '../../../vendor/tests/support/wasm';
import { DIACRITIC_COUNT, diacriticNumber } from '../protocol/rowcolumn-diacritics';
import {
  apc,
  closeHarnesses,
  ESC,
  flush,
  type GraphicsHarness,
  graphicsHarness,
  pngHeader,
  zeros,
} from './test-support/graphics-harness';

// Unicode placeholders (ADR 075) with the real engine: images shown where the terminal's
// text has U+10EEEE cells. Cells are 10x20 px, the screen is 20x6. tmux is not run; its
// output is written out as it redraws a pane.

type Ghostty = Awaited<ReturnType<typeof loadGhostty>>;

const MARKS = ['\u0305', '\u030d', '\u030e', '\u0310', '\u0312'];
const P = '\u{10eeee}';
const at = (row: number, col: number) => `${ESC}[${row + 1};${col + 1}H`;
/** Image row `r`, `cols` cells wide, every cell with its marks, in 256-colour `id`. */
const row = (r: number, cols = 4, id = 42) =>
  `${ESC}[38;5;${id}m${Array.from({ length: cols }, (_, c) => P + MARKS[r] + MARKS[c]).join('')}${ESC}[39m`;
/** A 40x40 px image, 4x2 cells. */
const image = (keys: string) => apc(`f=32,s=40,v=40,${keys}`, zeros(40 * 40 * 4));
const VIRTUAL = 'a=T,U=1,i=42,c=4,r=2,q=2';

let vt: Ghostty;
let engine: GhosttyTerminal;
let h: GraphicsHarness;

beforeAll(async () => {
  vt = await loadGhostty();
});
beforeEach(() => {
  engine = vt.createTerminal(20, 6, {});
  h = graphicsHarness({}, undefined, engine);
});
afterEach(async () => {
  h.g.dispose();
  engine.free();
  await closeHarnesses();
});

/** Where images show after the next frame: x, y, width and height of each piece. */
function shown(): number[][] {
  h.clock.frame();
  return h.overlay.width === 0 ? [] : h.shown.map((d) => d.rect.slice(4));
}
/** Transmits image 42 with a virtual placement and shows it at screen row 1, column 2. */
async function show(): Promise<void> {
  h.g.feed(image(VIRTUAL) + at(1, 2) + row(0) + at(2, 2) + row(1));
  await flush();
}

describe('virtual placements', () => {
  test('draw nothing and leave the cursor alone', async () => {
    h.g.feed(at(3, 5) + image(VIRTUAL));
    await flush();
    expect(engine.getCursor()).toMatchObject({ x: 5, y: 3 });
    expect(h.g.placements.size).toBe(0);
    expect(shown()).toEqual([]);
    expect(h.sent).toEqual([]);
  });

  test('a=p answers with the ids it was given', async () => {
    h.g.feed(image('a=t,i=42,q=2') + apc('a=p,U=1,i=42,p=7,c=4,r=2') + apc('a=p,U=1,i=9'));
    expect(h.sent).toEqual([
      `${ESC}_Gi=42,p=7;OK${ESC}\\`,
      `${ESC}_Gi=9;ENOENT:no such image${ESC}\\`,
    ]);
    await flush();
  });

  test('need no C=1 for a compressed PNG, as the cursor stays', async () => {
    const { deflateSync } = await import('node:zlib');
    const png = deflateSync(pngHeader(40, 40)).toString('base64');
    h.g.feed(apc('a=T,U=1,i=42,c=4,r=2,f=100,o=z,C=0', png) + row(0));
    await flush();
    expect(h.sent).toEqual([`${ESC}_Gi=42;OK${ESC}\\`]);
    expect(shown()).toEqual([[0, 0, 40, 20]]);
  });

  test('relative ones are EINVAL, and store nothing', () => {
    h.g.feed(image('a=T,U=1,i=42,P=1,Q=1'));
    expect(h.sent.join()).toContain('EINVAL');
    expect([h.g.images.size, h.g.virtual.size]).toEqual([0, 0]);
  });

  test('a placement id is one placement, virtual or not', async () => {
    h.g.feed(image('a=T,U=1,i=42,p=3,c=4,r=2') + apc('a=p,i=42,p=3,C=1'));
    expect([h.g.virtual.size, h.g.placements.size]).toEqual([0, 1]);
    h.g.feed(apc('a=p,U=1,i=42,p=3,c=4,r=2'));
    expect([h.g.virtual.size, h.g.placements.size]).toEqual([1, 0]);
    await flush();
  });

  test('a feature query for them is answered, in the middle of a transmission too', async () => {
    h.g.feed(apc('a=t,f=32,s=1,v=1,i=5,m=1', 'AAAA'));
    h.g.feed(apc('a=q,i=31,e=T,U=1') + apc('a=q,i=32,e=f') + apc('m=0', 'AA=='));
    await flush();
    expect(h.sent).toEqual([
      `${ESC}_Gi=31,e=T,U=1;OK${ESC}\\`,
      `${ESC}_Gi=32;OK${ESC}\\`,
      `${ESC}_Gi=5;OK${ESC}\\`,
    ]);
  });
});

describe('placeholder cells', () => {
  test('show the image in one piece where the text has them', async () => {
    await show();
    expect(shown()).toEqual([[20, 20, 40, 40]]);
  });

  test('find a 24-bit id, its high byte and the placement by the underline colour', async () => {
    const id = 0x02010203;
    h.g.feed(image(`a=T,U=1,i=${id},p=1,c=4,r=2`) + apc(`a=p,U=1,i=${id},p=258,c=2,r=1`));
    const cell = P + MARKS[0] + MARKS[0] + MARKS[2];
    h.g.feed(`${ESC}[38;2;1;2;3;58:2::0:1:2m${cell}${P}${ESC}[0m`);
    await flush();
    // 40x40 fitted in 2x1 cells (20x20 px)
    expect(shown()).toEqual([[0, 0, 20, 20]]);
    h.g.feed(`\r${ESC}[38;2;1;2;3;58:5:9m${cell}${P}${ESC}[0m`); // no placement 9
    expect(shown()).toEqual([]);
  });

  test('inherit from the left: only the row marks of the first column', async () => {
    h.g.feed(
      `${image(VIRTUAL)}${ESC}[38;5;42m${P}${MARKS[0]}${P}${P}${P}\r\n${P}${MARKS[1]}${P}${P}${P}`,
    );
    await flush();
    expect(shown()).toEqual([[0, 0, 40, 40]]);
  });

  test('stay blank for an unknown image, and show it once its decode finishes', async () => {
    h.g.feed(row(0));
    expect(shown()).toEqual([]);
    const release = h.decoder.hold();
    h.g.feed(image(VIRTUAL));
    await flush();
    expect(shown()).toEqual([]);
    release();
    await flush();
    expect(shown()).toEqual([[0, 0, 40, 20]]);
  });

  test('a mark that arrives in a later write is counted', async () => {
    h.g.feed(`${image(VIRTUAL)}${ESC}[38;5;42m${P}`);
    await flush();
    expect(shown()).toEqual([[0, 0, 10, 20]]);
    h.g.feed(MARKS[1]);
    h.clock.frame();
    expect(h.shown[0].rect).toEqual([0, 20, 10, 20, 0, 0, 10, 20]);
  });
});

test('the engine keeps every row and column mark with its placeholder', () => {
  const marks: string[] = [];
  for (let cp = 0x300; marks.length < DIACRITIC_COUNT; cp++) {
    if (diacriticNumber(cp) !== undefined) marks.push(String.fromCodePoint(cp));
  }
  // With and without grapheme clustering (mode 2027)
  for (const mode of ['l', 'h']) {
    for (const mark of marks) {
      engine.write(`${ESC}c${ESC}[?2027${mode}${P}${mark}${MARKS[0]}${mark}|`);
      expect(engine.placeholderCells(0)?.map((c) => c.text)).toEqual([P + mark + MARKS[0] + mark]);
    }
  }
});

describe('images follow the text', () => {
  test('on output that scrolls, into the scrollback and back in a scrolled view', async () => {
    await show();
    h.g.feed(`${at(5, 0)}\n`);
    expect(shown()).toEqual([[20, 0, 40, 40]]);
    h.g.feed('\n');
    expect(shown()).toEqual([[20, 0, 40, 20]]);
    h.g.feed('\n\n');
    expect(shown()).toEqual([]);
    expect(h.overlay.width).toBe(0);
    h.view.viewportY = 4;
    expect(shown()).toEqual([[20, 20, 40, 40]]);
  });

  test('at a fraction of a line, with the row above the viewport', async () => {
    await show();
    h.g.feed(`${at(5, 0)}\n\n`);
    h.view.scrollOffset = 5;
    expect(shown()).toEqual([[20, -15, 40, 40]]);
  });

  test('when part is overwritten, erased, or the screen is cleared', async () => {
    await show();
    h.g.feed(`${at(1, 3)}x`);
    expect(shown()).toEqual([
      [20, 20, 10, 20],
      [40, 20, 20, 20],
      [20, 40, 40, 20],
    ]);
    h.g.feed(`${at(1, 0)}${ESC}[K`);
    expect(shown()).toEqual([[20, 40, 40, 20]]);
    h.g.feed(`${ESC}[2J`);
    expect(shown()).toEqual([]);
    // The clear took the text only: the same image can be shown again
    h.g.feed(at(0, 0) + row(0));
    expect(shown()).toEqual([[0, 0, 40, 20]]);
  });

  test('across the alternate screen', async () => {
    await show();
    h.g.feed(`${ESC}[?1049h`);
    expect(shown()).toEqual([]);
    h.g.feed(at(0, 0) + row(0));
    expect(shown()).toEqual([[0, 0, 40, 20]]);
    h.g.feed(`${ESC}[?1049l`);
    expect(shown()).toEqual([[20, 20, 40, 40]]);
  });

  test('through a resize that reflows it', async () => {
    h.g.feed(image(VIRTUAL) + row(0));
    await flush();
    engine.resize(3, 6);
    expect(shown()).toEqual([
      [0, 0, 30, 20],
      [0, 20, 10, 20],
    ]);
  });

  test('through a tmux-like pane redraw and scroll region', async () => {
    h.g.feed(image(VIRTUAL));
    await flush();
    const pane = (top: number) =>
      `${at(top, 11)}${row(0)}${ESC}(B${ESC}[m${at(top + 1, 11)}${row(1)}`;
    h.g.feed(`${ESC}[?1049h${at(0, 10)}│${pane(2)}`);
    expect(shown()).toEqual([[110, 40, 40, 40]]);
    // The region scrolls one line, then the pane is redrawn a row lower
    h.g.feed(`${ESC}[1;5r${at(4, 0)}\n${ESC}[r`);
    expect(shown()).toEqual([[110, 20, 40, 40]]);
    h.g.feed(`${at(1, 11)}${ESC}[K${pane(2)}`);
    expect(shown()).toEqual([[110, 40, 40, 40]]);
  });
});

test('a passthrough tmux did not unwrap is ignored: no image, no text', () => {
  h.g.feed(`a${ESC}Ptmux;${ESC}${ESC}_Ga=p,U=1,i=42;${ESC}${ESC}\\${ESC}\\b`);
  expect([h.sent, h.g.virtual.size]).toEqual([[], 0]);
  expect(engine.getCursor()).toMatchObject({ x: 2, y: 0 });
});

describe('deletes and reuse', () => {
  test('d=a and d=A leave them; d=i, d=I, d=n and d=r delete them', async () => {
    await show();
    h.g.feed(apc('a=d') + apc('a=d,d=A') + apc('a=d,d=z,z=0'));
    expect(shown()).toEqual([[20, 20, 40, 40]]);
    h.g.feed(apc('a=d,d=i,i=42'));
    expect(shown()).toEqual([]);
    expect(h.g.images.ids()).toEqual([42]);
    h.g.feed(apc('a=p,U=1,i=42,c=4,r=2,q=2'));
    expect(shown()).toHaveLength(1);
    h.g.feed(apc('a=d,d=r,x=40,y=41') + apc('a=d,d=n,I=42'));
    expect(shown()).toHaveLength(1);
    h.g.feed(apc('a=d,d=r,x=42,y=50'));
    expect(shown()).toEqual([]);
    h.g.feed(apc('a=d,d=R,x=1,y=50'));
    expect(h.g.images.size).toBe(0);
  });

  test('d=I with a placement id frees the image with its last placement', async () => {
    await show();
    h.g.feed(apc('a=p,U=1,i=42,p=2,c=4,r=2,q=2') + apc('a=d,d=I,i=42,p=2'));
    expect([h.g.images.size, h.g.virtual.size]).toEqual([1, 1]);
    h.g.feed(apc('a=d,d=I,i=42'));
    expect([h.g.images.size, h.g.virtual.size]).toEqual([0, 0]);
    expect(shown()).toEqual([]);
  });

  test('an image named by number is deleted by number', async () => {
    h.g.feed(image('a=T,U=1,I=7,c=4,r=2'));
    await flush();
    h.g.feed(apc('a=d,d=N,I=7'));
    expect([h.g.images.size, h.g.virtual.size]).toEqual([0, 0]);
  });

  test('sending the id again keeps the old frame until the new one decodes', async () => {
    await show();
    const [first] = h.decoder.bitmaps;
    const release = h.decoder.hold();
    h.g.feed(image(VIRTUAL));
    shown();
    expect(h.shown.map((d) => d.bitmap)).toEqual([first]);
    release();
    await flush();
    shown();
    expect(h.shown.map((d) => d.bitmap)).toEqual([h.decoder.bitmaps[1]]);
    // Without a new virtual placement the old one went with the old image
    h.g.feed(image('a=t,i=42,q=2'));
    expect(shown()).toEqual([]);
    await flush();
  });

  test('a failed decode and an evicted image leave blank cells', async () => {
    await show();
    h.g.images.drop(42);
    expect(shown()).toEqual([]);
    h.g.feed(apc(`f=32,s=2,v=2,${VIRTUAL}`, zeros(3)));
    await flush();
    expect([h.g.images.size, h.g.virtual.size]).toEqual([0, 0]);
    expect(shown()).toEqual([]);
  });

  test('after a reconnect a replay without the images shows blank cells', async () => {
    await show();
    h.g.reset();
    h.g.feed(at(1, 2) + row(0));
    expect(shown()).toEqual([]);
    expect(h.g.virtual.size).toBe(0);
  });
});

describe('cost', () => {
  test('without a virtual placement the text is never looked at', async () => {
    let reads = 0;
    const real = engine.placeholderCells.bind(engine);
    engine.placeholderCells = (r) => {
      reads++;
      return real(r);
    };
    h.g.feed(image('a=T,i=1,C=1') + row(0));
    await flush();
    shown();
    expect(reads).toBe(0);
    h.g.feed(image(VIRTUAL));
    await flush();
    shown();
    expect(reads).toBe(6);
    shown();
    expect(reads).toBe(6);
  });

  test('output that moves no placeholder does not repaint', async () => {
    await show();
    shown();
    const { repaints } = h.counts;
    h.g.feed(`${at(4, 0)}hello`);
    shown();
    expect(h.counts.repaints).toBe(repaints);
    h.g.feed(at(4, 0) + row(0));
    shown();
    expect(h.counts.repaints).toBe(repaints + 1);
  });
});

test('images placed on the screen are drawn over those in the text', async () => {
  h.g.feed(image('a=T,i=1,C=1') + image(VIRTUAL) + row(0));
  await flush();
  shown();
  expect(h.shown.map((d) => d.bitmap)).toEqual([h.decoder.bitmaps[1], h.decoder.bitmaps[0]]);
});
