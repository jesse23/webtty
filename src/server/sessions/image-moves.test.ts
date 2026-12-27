// Tests for ImageMoves: which graphics commands leave a cursor move, and that the client's
// KittyGraphics moves the cursor by it exactly as by the image itself (ADR 072).
import { afterEach, describe, expect, test } from 'bun:test';
import {
  apc,
  b64,
  closeHarnesses,
  flush,
  graphicsHarness,
  pngHeader,
  zeros,
} from '../../client/features/kitty/graphics/test-support/graphics-harness';
import { rowText } from '../../client/vendor/tests/support/terminal-text';
import { loadGhostty } from '../../client/vendor/tests/support/wasm';
import { ImageMoves } from './image-moves';
import { KittyStripper } from './kitty-stripper';

afterEach(closeHarnesses);

/** The command stored for an image `w` x `h` pixels, with cells when given. */
const move = (w: number, h: number, cells = '') =>
  `\x1b_Ga=T,q=2,f=24,s=1,v=1,w=${w},h=${h}${cells}\x1b\\`;

const PNG = b64(pngHeader(30, 50));

describe('ImageMoves', () => {
  test.each<[name: string, head: string, kept: string]>([
    ['raw pixels', 'Ga=T,f=24,s=20,v=40;AAAA', move(20, 40)],
    ['raw pixels, default format', 'Ga=T,s=20,v=40,i=7,o=z;AAAA', move(20, 40)],
    ['a PNG', `Ga=T,f=100;${PNG}`, move(30, 50)],
    ['cells', 'Ga=T,s=20,v=40,c=5,r=6;AAAA', move(20, 40, ',c=5,r=6')],
    ['columns only', 'Ga=T,s=20,v=40,c=5;AAAA', move(20, 40, ',c=5')],
    ['a source rectangle', 'Ga=T,s=20,v=40,x=5,y=6,w=7,h=8;AAAA', move(7, 8)],
    ['a source offset', 'Ga=T,s=20,v=40,x=5,y=60;AAAA', move(15, 1)],
    ['no payload', 'Ga=T,s=20,v=40', move(20, 40)],
    ['C=1 does not move', 'Ga=T,C=1,s=20,v=40;AAAA', ''],
    ['a virtual placement does not move', 'Ga=T,U=1,c=4,r=2,s=20,v=40;AAAA', ''],
    ['a transmission does not move', 'Ga=t,s=20,v=40;AAAA', ''],
    ['the default action does not move', 'Gs=20,v=40;AAAA', ''],
    ['a placement of a stored image is not followed', 'Ga=p,i=1,c=2,r=2', ''],
    ['a delete does not move', 'Ga=d', ''],
    ['another medium is refused', 'Ga=T,t=f,s=20,v=40;AAAA', ''],
    ['an unknown format is refused', 'Ga=T,f=7,s=20,v=40;AAAA', ''],
    ['a compressed PNG is refused', `Ga=T,f=100,o=z;${PNG}`, ''],
    ['a payload that is no PNG is refused', `Ga=T,f=100;${zeros(33)}`, ''],
    ['a cut PNG header is refused', `Ga=T,f=100;${PNG.slice(0, 20)}`, ''],
    ['a PNG with no width is refused', `Ga=T,f=100;${b64(pngHeader(0, 50))}`, ''],
    ['raw pixels with no size are refused', 'Ga=T;AAAA', ''],
    ['a size that is no whole number is refused', 'Ga=T,s=1.5,v=-2;AAAA', ''],
    ['too many pixels are refused', 'Ga=T,s=99999,v=99999;AAAA', ''],
  ])('%s', (_name, head, kept) => {
    expect(new ImageMoves().read(head)).toBe(kept);
  });

  test('a chunked image moves the cursor at its last chunk', () => {
    const moves = new ImageMoves();
    expect(moves.read(`Ga=T,f=100,m=1;${PNG}`)).toBe('');
    expect(moves.read('Gm=1;AAAA')).toBe('');
    expect(moves.read('Gm=0;AAAA')).toBe(move(30, 50));
    expect(moves.read('Gm=0;AAAA')).toBe('');
  });

  test('a chunked image that does not move leaves nothing, and the next one is read', () => {
    const moves = new ImageMoves();
    expect(moves.read('Ga=T,C=1,s=20,v=40,m=1;AAAA')).toBe('');
    expect(moves.read('Gm=0;AAAA')).toBe('');
    expect(moves.read('Ga=T,s=20,v=40;AAAA')).toBe(move(20, 40));
  });

  test('a command over the size limit leaves nothing', () => {
    expect(new ImageMoves().read('Ga=T,s=20,v=40;AAAA', true)).toBe('');
  });
});

describe('in the client', () => {
  const raw = (keys: string, w: number, h: number) =>
    apc(`a=T,f=24,s=${w},v=${h}${keys}`, zeros(w * h * 3));

  test.each<[name: string, output: string]>([
    ['raw pixels', raw('', 25, 65)],
    ['cells', raw(',c=5,r=6', 25, 65)],
    ['columns only', raw(',c=5', 25, 65)],
    ['rows only', raw(',r=6', 25, 65)],
    ['zero cells', raw(',c=0,r=0', 25, 65)],
    ['a source rectangle', raw(',x=3,y=4,w=11,h=50', 25, 65)],
    ['a source offset', raw(',x=12,y=30', 25, 65)],
    ['C=1', raw(',C=1', 25, 65)],
    ['an id that asks for a reply', raw(',i=5', 25, 65)],
    ['a PNG in chunks', apc('a=T,f=100,m=1', PNG) + apc('m=0')],
    ['a refused medium', apc('a=T,t=f,f=100', PNG)],
    ['a refused compressed PNG', apc('a=T,f=100,o=z', PNG)],
  ])(
    '%s moves the cursor like the image, draws nothing and answers nothing',
    async (_n, output) => {
      for (const [cell, dpr] of [
        [{ width: 10, height: 20 }, 1],
        [{ width: 8.4, height: 17 }, 2],
        [{ width: 7.2, height: 16.5 }, 1.25],
      ] as const) {
        const live = graphicsHarness({}, cell);
        const replayed = graphicsHarness({}, cell);
        live.win.devicePixelRatio = dpr;
        replayed.win.devicePixelRatio = dpr;
        live.g.feed(`before${output}after`);
        replayed.g.feed(new KittyStripper().strip(`before${output}after`));
        expect(replayed.written.join('')).toBe(live.written.join(''));
        await flush();
        expect(replayed.sent).toEqual([]);
        expect(replayed.decoder.bitmaps).toEqual([]);
        expect(replayed.g.placements.size).toBe(0);
        expect(replayed.g.images.size).toBe(0);
      }
    },
  );

  test('a replay of a thousand images in one message keeps every move', () => {
    const { g, written } = graphicsHarness();
    g.feed(move(3000, 2000).repeat(1000));
    expect(written).toHaveLength(1000);
  });

  test('text drawn beside an image lands on the same rows of a real terminal', async () => {
    const ghostty = await loadGhostty();
    const screenOf = (chunks: string[]): string[] => {
      const vt = ghostty.createTerminal(40, 10);
      const { g, written, cursor } = graphicsHarness();
      for (const chunk of chunks) {
        Object.assign(cursor, vt.getCursor());
        g.feed(chunk);
        vt.write(written.splice(0).join(''));
        vt.update();
      }
      const rows = Array.from({ length: 10 }, (_, y) => rowText(vt, y));
      vt.free();
      return rows;
    };
    const stripper = new KittyStripper();
    // A 60x80 px logo (6 x 4 cells), then its info lines from the logo's first row down.
    const chunks = [
      '$ info\r\n',
      raw('', 60, 80),
      '\x1b[3A\r\x1b[8Cone\r\n\x1b[8Ctwo\r\n\r\n\r\n$ ',
    ];
    const live = screenOf(chunks);
    expect(live.slice(0, 6)).toEqual(['$ info', '        one', '        two', '', '', '$']);
    expect(screenOf(chunks.map((chunk) => stripper.strip(chunk)))).toEqual(live);
    // Without the move, `one` would overwrite the command line.
    expect(screenOf([chunks[0], chunks[2]])).not.toEqual(live);
  });
});
