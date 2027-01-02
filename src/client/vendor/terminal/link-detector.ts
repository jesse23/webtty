// Derived from coder/ghostty-web lib/link-detector.ts and lib/providers/osc8-link-provider.ts and lib/providers/url-regex-provider.ts (MIT, see LICENSE and PROVENANCE.md in terminal/).
// The links on a row (object): OSC 8 hyperlinks, then URLs in the plain text, kept per row
// until the content changes. The mouse controller asks for the one under the pointer.

import type { EngineCell } from '../engine/cell-types';
import type { EngineTerminal } from '../engine/engine-types';
import type { ILink } from './link-types';

/** The engine calls the links are read with. */
export type LinkEngine = Pick<
  EngineTerminal,
  | 'getLine'
  | 'getHyperlinkUri'
  | 'getScrollbackLength'
  | 'getScrollbackLine'
  | 'getScrollbackHyperlinkUri'
>;

/** A known scheme and the characters of a URL after it; no file paths (./, ../ or a bare /). */
const URLS =
  /(?:https?:\/\/|mailto:|ftp:\/\/|ssh:\/\/|git:\/\/|tel:|magnet:|gemini:\/\/|gopher:\/\/|news:)[\w\-.~:/?#@!$&*+,;=%]+/gi;
/** Punctuation at the end of a URL that is unlikely to be part of it. */
const TRAILING_PUNCTUATION = /[.,;!?)\]]+$/;
/** A bare scheme such as "https://" is no link. */
const MIN_URL_LENGTH = 9;

/** A link over the cells from column `start` to column `end` of `row`, both inclusive. */
function rowLink(url: string, row: number, start: number, end: number): ILink {
  return {
    text: url,
    range: { start: { x: start, y: row }, end: { x: end, y: row } },
    // In a new tab without an opener; a plain click opens nothing
    activate: (event) => {
      if (event.ctrlKey || event.metaKey) window.open(url, '_blank', 'noopener,noreferrer');
    },
  };
}

/** Runs of cells with the same hyperlink; one wrapped onto the next row is a link of its own there. */
function hyperlinks(
  cells: EngineCell[],
  row: number,
  uriAt: (col: number) => string | null
): ILink[] {
  const links: ILink[] = [];
  const linked = (col: number) => (cells[col]?.hyperlink_id ? uriAt(col) : null);
  for (let col = 0; col < cells.length; col++) {
    const uri = linked(col);
    if (!uri) continue;
    const start = col;
    while (linked(col + 1) === uri) col++;
    links.push(rowLink(uri, row, start, col));
  }
  return links;
}

/** URLs in the text of one row, without the punctuation after them. */
function textUrls(cells: EngineCell[], row: number): ILink[] {
  // One UTF-16 unit per cell, so that an index in the text is a column: an emoji has two
  const text = cells
    .map(({ codepoint: c }) => (c < 32 || c > 0xffff ? ' ' : String.fromCodePoint(c)))
    .join('');
  const links: ILink[] = [];
  for (const match of text.matchAll(URLS)) {
    const url = match[0].replace(TRAILING_PUNCTUATION, '');
    if (url.length < MIN_URL_LENGTH) continue;
    links.push(rowLink(url, row, match.index, match.index + url.length - 1));
  }
  return links;
}

/** Finds the link under a cell. */
export class LinkDetector {
  /** The links of the rows looked at since the content last changed, hyperlinks first. */
  private readonly rows = new Map<number, ILink[]>();

  /** `engine` is undefined before open() and after dispose(). */
  constructor(private readonly engine: () => LinkEngine | undefined) {}

  /** The link at column `col` of `row` (0 = the oldest scrollback row), or undefined. */
  async getLinkAt(col: number, row: number): Promise<ILink | undefined> {
    let links = this.rows.get(row);
    if (!links) {
      links = this.linksOn(row);
      this.rows.set(row, links);
    }
    return links.find(({ range }) => col >= range.start.x && col <= range.end.x);
  }

  private linksOn(row: number): ILink[] {
    const engine = this.engine();
    if (!engine) return [];
    const y = row - engine.getScrollbackLength();
    const cells = y < 0 ? engine.getScrollbackLine(row) : engine.getLine(y);
    if (!cells) return [];
    const uriAt = (col: number) =>
      y < 0 ? engine.getScrollbackHyperlinkUri(row, col) : engine.getHyperlinkUri(y, col);
    return [...hyperlinks(cells, row, uriAt), ...textUrls(cells, row)];
  }

  /** The content changed. */
  invalidateCache(): void {
    this.rows.clear();
  }

  dispose(): void {
    this.invalidateCache();
  }
}
