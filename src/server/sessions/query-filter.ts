// Takes terminal queries out of output (util, pure, and an object for a stream, ADR 076), for
// a tab that must not answer them: another one does, or did when the output was live.

/**
 * A whole query libghostty-vt answers (a test runs them through it), or one it may answer
 * later. An OSC that also sets something is not matched: dropping it would lose the setting.
 * One right after a lone ESC is kept, as that ESC would then join the text that follows.
 */
const QUERY = new RegExp(
  [
    '(?<!\\x1b)\\x1b(?:Z', // DECID
    '\\[[>=]?0?c', // DA1, DA2, DA3
    '\\[>0?q', // XTVERSION
    '\\[\\??[0-9]+n', // DSR: status, cursor position, colour scheme
    '\\[\\??[0-9]+\\$p', // DECRQM
    '\\[(?:1[13-9]|2[01])(?:;[0-9]+)?t', // XTWINOPS reports
    '\\[\\?u', // kitty keyboard flags
    // DECRQSS, XTGETTCAP, and the glyph protocol's support and codepoint queries
    '(?:P[$+]q|_25a1;[sq])[^\\x07\\x18\\x1a\\x1b]*\\x1b\\\\',
    // Colours (10-19 dynamic, 4 and 5 palette, 21 kitty) and a kitty clipboard read
    '\\](?:1[0-9](?:;\\?)+|[45](?:;[0-9]+;\\?)+|21(?:;[^;=\\x07\\x18\\x1a\\x1b]+=\\?)+' +
      '|5522;(?:[^;\\x07\\x18\\x1a\\x1b]*:)?type=read[^\\x07\\x18\\x1a\\x1b]*)(?:\\x07|\\x1b\\\\))',
  ].join('|'),
  'g',
);

/** `text` without its complete queries. One cut off at either end is left as it is. */
export function dropQueries(text: string): string {
  return text.includes('\x1b') ? text.replace(QUERY, '') : text;
}

/** Longest unfinished query held back; anything longer is not one. */
const MAX_HELD = 4096;

/** The unfinished start of a {@link QUERY} at the end of the output. */
const PARTIAL = new RegExp(
  '\\x1b(?:\\[[>=?]?[0-9;]*\\$?|P[$+]?|_(?:2(?:5(?:a(?:1;?)?)?)?)?|\\][0-9]*' +
    '|(?:P[$+]q|_25a1;[sq]|\\](?:1[0-9]|4|5|21|5522);)[^\\x07\\x18\\x1a\\x1b]*\\x1b?)?$',
);

/** Takes the queries out of a stream of output chunks, also those split across them. */
export class QueryFilter {
  private held = '';

  /** The part of `data`, and of what was held back, to send now. */
  push(data: string): string {
    if (!this.held && !data.includes('\x1b')) return data;
    const text = dropQueries(this.held + data);
    const from = Math.max(0, text.length - MAX_HELD);
    const at = text.slice(from).search(PARTIAL);
    this.held = at < 0 ? '' : text.slice(from + at);
    return at < 0 ? text : text.slice(0, from + at);
  }

  /** What is held back, for a tab that gets the output unfiltered from here on. */
  release(): string {
    const held = this.held;
    this.held = '';
    return held;
  }
}
