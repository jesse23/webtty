// Derived from coder/ghostty-web lib/link-detector.ts and lib/providers/osc8-link-provider.ts and lib/providers/url-regex-provider.ts (MIT, see LICENSE and PROVENANCE.md in terminal/).
// The link under a cell (util): of the row's OSC 8 hyperlinks, then the URLs in its plain
// text. The mouse controller asks for the one under the pointer.

import type { EngineCell } from '../../engine/cell-types';
import type { EngineTerminal } from '../../engine/engine-types';

/** A link on one row, from column `startCol` to column `endCol`, both inclusive. */
export interface Link {
  url: string;
  startCol: number;
  endCol: number;
}

/** A known scheme and the characters of a URL after it; no file paths (./, ../ or a bare /). */
const URLS =
  /(?:https?:\/\/|mailto:|ftp:\/\/|ssh:\/\/|git:\/\/|tel:|magnet:|gemini:\/\/|gopher:\/\/|news:)[\w\-.~:/?#@!$&*+,;=%]+/gi;
/** Punctuation at the end of a URL that is unlikely to be part of it. */
const TRAILING_PUNCTUATION = /[.,;!?)\]]+$/;
/** A bare scheme such as "https://" is no link. */
const MIN_URL_LENGTH = 9;

/**
 * The link at column `col` of `row` (0 = the oldest scrollback row), or undefined. A
 * hyperlink wins over a URL it is written on.
 */
export function findLink(
  engine: Pick<EngineTerminal, 'rowAt' | 'linkAt'>,
  col: number,
  row: number,
): Link | undefined {
  const cells = engine.rowAt(row)?.cells;
  if (!cells) return undefined;
  const links = [...hyperlinks(cells, (c) => engine.linkAt(row, c)), ...textUrls(cells)];
  return links.find(({ startCol, endCol }) => col >= startCol && col <= endCol);
}

/**
 * Runs of cells with the same hyperlink; one wrapped onto the next row is a link of its
 * own there.
 */
function hyperlinks(cells: EngineCell[], uriAt: (col: number) => string | null): Link[] {
  const links: Link[] = [];
  const linked = (col: number) => (cells[col]?.hyperlink_id ? uriAt(col) : null);
  for (let col = 0; col < cells.length; col++) {
    const url = linked(col);
    if (!url) continue;
    const startCol = col;
    while (linked(col + 1) === url) col++;
    links.push({ url, startCol, endCol: col });
  }
  return links;
}

/** URLs in the text of one row, without the punctuation after them. */
function textUrls(cells: EngineCell[]): Link[] {
  // One UTF-16 unit per cell, so that an index in the text is a column: an emoji has two
  const text = cells
    .map(({ codepoint: c }) => (c > 0xffff ? ' ' : String.fromCodePoint(c)))
    .join('');
  const links: Link[] = [];
  for (const match of text.matchAll(URLS)) {
    const url = match[0].replace(TRAILING_PUNCTUATION, '');
    if (url.length < MIN_URL_LENGTH) continue;
    links.push({ url, startCol: match.index, endCol: match.index + url.length - 1 });
  }
  return links;
}
