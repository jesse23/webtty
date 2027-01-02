import { afterEach, beforeAll, describe, expect, test } from 'bun:test';
import type { EngineTerminal, TerminalEngine } from '../../engine/engine-types';
import { LinkDetector } from '../../terminal/link-detector';
import type { ILink } from '../../terminal/link-types';
import { loadEngine } from '../support/wasm';

// The links on the rows of a real engine: OSC 8 runs grouped by URI, the URL schemes and the
// punctuation the text search knows, which of the two wins, the cache, and activation.

const A = 'https://a.example';
const B = 'https://b.example';
/** `text` as an OSC 8 hyperlink. */
const osc8 = (uri: string, text: string) => `\x1b]8;;${uri}\x1b\\${text}\x1b]8;;\x1b\\`;

let engine: TerminalEngine;
beforeAll(async () => {
  engine = await loadEngine();
});

const open: EngineTerminal[] = [];
afterEach(() => {
  for (const term of open.splice(0)) term.free();
});

/** A terminal of 2 rows with `output` in it, and a detector on it. */
function screen(output: string, cols = 80) {
  const term = engine.createTerminal(cols, 2);
  open.push(term);
  term.write(output);
  const detector = new LinkDetector(() => term);
  /** The links of a row as text, first and last column. */
  const linksOn = async (row: number) => {
    const found = new Set<ILink>();
    for (let col = -1; col <= cols; col++) {
      const link = await detector.getLinkAt(col, row);
      if (!link) continue;
      found.add(link);
      expect(col).toBeWithin(link.range.start.x, link.range.end.x + 1);
    }
    return [...found].map(({ text, range }) => {
      expect([range.start.y, range.end.y]).toEqual([row, row]);
      return [text, range.start.x, range.end.x];
    });
  };
  return { term, detector, linksOn };
}

const urls = async (text: string) => (await screen(text).linksOn(0)).map(([url]) => url);

describe('OSC 8 hyperlinks', () => {
  test('neighbouring cells with the same URI are one link per run', async () => {
    const { linksOn } = screen(` ${osc8(A, 'aa')}${osc8(B, 'bb')} ${osc8(A, 'a')}`, 10);
    expect(await linksOn(0)).toEqual([
      [A, 1, 2],
      [B, 3, 4],
      [A, 6, 6],
    ]);
  });

  test('rows count from the oldest in the scrollback, and a row that is not there has none', async () => {
    const { linksOn } = screen(`${osc8(A, 'old')}\r\n${osc8(B, 'mid')}\r\n${osc8(A, 'new')}`, 10);
    expect(await linksOn(0)).toEqual([[A, 0, 2]]);
    expect(await linksOn(1)).toEqual([[B, 0, 2]]);
    expect(await linksOn(2)).toEqual([[A, 0, 2]]);
    expect(await linksOn(3)).toEqual([]);
    expect(await linksOn(-1)).toEqual([]);
  });

  test('the alternate screen starts at row 0', async () => {
    const { linksOn } = screen(`1\r\n2\r\n3\x1b[?1049h\x1b[H${osc8(A, 'alt')}`, 10);
    expect(await linksOn(0)).toEqual([[A, 0, 2]]);
    expect(await linksOn(2)).toEqual([]);
  });

  test('a link wrapped onto the next row is a link of its own on each', async () => {
    const { linksOn } = screen(osc8(A, 'wrapped'), 4);
    expect(await linksOn(0)).toEqual([[A, 0, 3]]);
    expect(await linksOn(1)).toEqual([[A, 0, 2]]);
  });

  test('a hyperlink wins over the URL it is written on', async () => {
    const { detector } = screen(`${osc8(A, 'https')}://b.example`);
    expect((await detector.getLinkAt(2, 0))?.text).toBe(A);
    expect((await detector.getLinkAt(5, 0))?.text).toBe(B);
  });
});

describe('URLs in the text', () => {
  test.each([
    'https://example.com/a?b=c#d',
    'http://example.com',
    'mailto:me@example.com',
    'ftp://files.example.com',
    'ssh://host.example.com',
    'git://host.example.com/r',
    'tel:+15551234567',
    'magnet:?xt=urn:btih:abc',
    'gemini://capsule.example',
    'gopher://hole.example',
    'news:comp.lang.c',
  ])('finds %s', async (url) => {
    expect(await urls(`see ${url} here`)).toEqual([url]);
  });

  test('ignores file paths and unknown schemes', async () => {
    expect(await urls('./a/b ../c /usr/bin file://x/y javascript:alert(1)')).toEqual([]);
  });

  test.each([
    ['(https://example.com/x).', 'https://example.com/x'],
    ['https://example.com/x, next', 'https://example.com/x'],
    ['https://example.com/x!?;', 'https://example.com/x'],
    ['[https://example.com/x]', 'https://example.com/x'],
  ])('drops the trailing punctuation of %p', async (line, url) => {
    expect(await urls(line)).toEqual([url]);
  });

  test('skips a URL of 8 characters or fewer, as a bare scheme', async () => {
    expect(await urls('http://a https://')).toEqual([]);
    expect(await urls('http://ab')).toEqual(['http://ab']);
  });

  test('ranges cover the URL on its row, without the dropped punctuation', async () => {
    expect(await screen('\r\ngo https://x.io/p. then http://y.io').linksOn(1)).toEqual([
      ['https://x.io/p', 3, 16],
      ['http://y.io', 24, 34],
    ]);
  });

  test('every row is searched from its start, whatever was found before', async () => {
    const { linksOn, detector } = screen(`https://first.example/long/path ${B}\r\n${A}`);
    expect((await linksOn(0)).map(([url]) => url)).toEqual(['https://first.example/long/path', B]);
    expect((await linksOn(1)).map(([url]) => url)).toEqual([A]);
    detector.invalidateCache();
    expect((await linksOn(1)).map(([url]) => url)).toEqual([A]);
  });

  test('a URL after an emoji is found in its own columns', async () => {
    expect(await screen(`\u{1F600} ${A}`).linksOn(0)).toEqual([[A, 3, 19]]);
  });

  test('cells that were never written break a URL like spaces', async () => {
    expect(await screen(`${A}\x1b[C${A}`).linksOn(0)).toEqual([
      [A, 0, 16],
      [A, 18, 34],
    ]);
  });
});

describe('LinkDetector', () => {
  test('reads a row once until the cache is invalidated', async () => {
    const { term, detector } = screen('');
    const read: number[] = [];
    const counted = new LinkDetector(() => ({
      getScrollbackLength: () => 0,
      getLine: (y) => {
        read.push(y);
        return term.getLine(y);
      },
      getHyperlinkUri: () => null,
      getScrollbackLine: () => null,
      getScrollbackHyperlinkUri: () => null,
    }));
    await counted.getLinkAt(0, 0);
    await counted.getLinkAt(1, 0);
    expect(read).toEqual([0]);
    counted.invalidateCache();
    await counted.getLinkAt(1, 0);
    expect(read).toEqual([0, 0]);

    // The same link object until then: the mouse controller compares it
    term.write(A);
    const link = await detector.getLinkAt(0, 0);
    expect(link).toBeDefined();
    expect(await detector.getLinkAt(5, 0)).toBe(link as ILink);
    detector.dispose();
    expect(await detector.getLinkAt(5, 0)).not.toBe(link as ILink);
  });

  test('without an engine there are none', async () => {
    expect(await new LinkDetector(() => undefined).getLinkAt(0, 0)).toBeUndefined();
  });
});

describe('activating a link', () => {
  const g = globalThis as Record<string, unknown>;
  const saved = g.window;
  afterEach(() => {
    g.window = saved;
  });

  test.each([
    ['a hyperlink', osc8(B, 'text'), B],
    ['a URL', A, A],
  ])('%s opens in a new tab only with Ctrl or Cmd held', async (_, output, url) => {
    const opened: unknown[][] = [];
    g.window = { open: (...args: unknown[]) => opened.push(args) };
    const link = await screen(output).detector.getLinkAt(0, 0);
    link?.activate({ ctrlKey: false, metaKey: false });
    expect(opened).toEqual([]);
    link?.activate({ ctrlKey: true, metaKey: false });
    link?.activate({ ctrlKey: false, metaKey: true });
    expect(opened).toEqual([
      [url, '_blank', 'noopener,noreferrer'],
      [url, '_blank', 'noopener,noreferrer'],
    ]);
  });
});
