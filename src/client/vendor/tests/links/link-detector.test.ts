import { afterEach, beforeAll, describe, expect, test } from 'bun:test';
import type { EngineTerminal, TerminalEngine } from '../../engine/engine-types';
import { findLink } from '../../terminal/link-detector';
import { loadEngine } from '../support/wasm';

// The links on the rows of a real engine: OSC 8 runs grouped by URI, the URL schemes and the
// punctuation the text search knows, and which of the two wins.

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

/** A terminal of 2 rows with `output` in it. */
function screen(output: string, cols = 80) {
  const term = engine.createTerminal(cols, 2);
  open.push(term);
  term.write(output);
  /** The links of a row as text, first and last column. */
  const linksOn = (row: number) => {
    const found = new Map<number, [string, number, number]>();
    for (let col = -1; col <= cols; col++) {
      const link = findLink(term, col, row);
      if (!link) continue;
      found.set(link.startCol, [link.url, link.startCol, link.endCol]);
      expect(col).toBeWithin(link.startCol, link.endCol + 1);
    }
    return [...found.values()];
  };
  return { term, linksOn };
}

const urls = (text: string) =>
  screen(text)
    .linksOn(0)
    .map(([url]) => url);

describe('OSC 8 hyperlinks', () => {
  test('neighbouring cells with the same URI are one link per run', () => {
    const { linksOn } = screen(` ${osc8(A, 'aa')}${osc8(B, 'bb')} ${osc8(A, 'a')}`, 10);
    expect(linksOn(0)).toEqual([
      [A, 1, 2],
      [B, 3, 4],
      [A, 6, 6],
    ]);
  });

  test('rows count from the oldest in the scrollback, and a row that is not there has none', () => {
    const { linksOn } = screen(`${osc8(A, 'old')}\r\n${osc8(B, 'mid')}\r\n${osc8(A, 'new')}`, 10);
    expect(linksOn(0)).toEqual([[A, 0, 2]]);
    expect(linksOn(1)).toEqual([[B, 0, 2]]);
    expect(linksOn(2)).toEqual([[A, 0, 2]]);
    expect(linksOn(3)).toEqual([]);
    expect(linksOn(-1)).toEqual([]);
  });

  test('the alternate screen starts at row 0', () => {
    const { linksOn } = screen(`1\r\n2\r\n3\x1b[?1049h\x1b[H${osc8(A, 'alt')}`, 10);
    expect(linksOn(0)).toEqual([[A, 0, 2]]);
    expect(linksOn(2)).toEqual([]);
  });

  test('a link wrapped onto the next row is a link of its own on each', () => {
    const { linksOn } = screen(osc8(A, 'wrapped'), 4);
    expect(linksOn(0)).toEqual([[A, 0, 3]]);
    expect(linksOn(1)).toEqual([[A, 0, 2]]);
  });

  test('a hyperlink wins over the URL it is written on', () => {
    const { term } = screen(`${osc8(A, 'https')}://b.example`);
    expect(findLink(term, 2, 0)?.url).toBe(A);
    expect(findLink(term, 5, 0)?.url).toBe(B);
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
  ])('finds %s', (url) => {
    expect(urls(`see ${url} here`)).toEqual([url]);
  });

  test('ignores file paths and unknown schemes', () => {
    expect(urls('./a/b ../c /usr/bin file://x/y javascript:alert(1)')).toEqual([]);
  });

  test.each([
    ['(https://example.com/x).', 'https://example.com/x'],
    ['https://example.com/x, next', 'https://example.com/x'],
    ['https://example.com/x!?;', 'https://example.com/x'],
    ['[https://example.com/x]', 'https://example.com/x'],
  ])('drops the trailing punctuation of %p', (line, url) => {
    expect(urls(line)).toEqual([url]);
  });

  test('skips a URL of 8 characters or fewer, as a bare scheme', () => {
    expect(urls('http://a https://')).toEqual([]);
    expect(urls('http://ab')).toEqual(['http://ab']);
  });

  test('ranges cover the URL on its row, without the dropped punctuation', () => {
    expect(screen('\r\ngo https://x.io/p. then http://y.io').linksOn(1)).toEqual([
      ['https://x.io/p', 3, 16],
      ['http://y.io', 24, 34],
    ]);
  });

  test('every row is searched from its start, whatever was found before', () => {
    const { linksOn } = screen(`https://first.example/long/path ${B}\r\n${A}`);
    expect(linksOn(0).map(([url]) => url)).toEqual(['https://first.example/long/path', B]);
    expect(linksOn(1).map(([url]) => url)).toEqual([A]);
  });

  test('a URL after an emoji is found in its own columns', () => {
    expect(screen(`\u{1F600} ${A}`).linksOn(0)).toEqual([[A, 3, 19]]);
  });

  test('cells that were never written break a URL like spaces', () => {
    expect(screen(`${A}\x1b[C${A}`).linksOn(0)).toEqual([
      [A, 0, 16],
      [A, 18, 34],
    ]);
  });
});
