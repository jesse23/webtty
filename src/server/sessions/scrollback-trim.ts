// Cuts the stored scrollback to its limit without starting it inside an escape sequence or
// a surrogate pair, whose rest a replay would print as text (util, pure, ADR 072).

/**
 * One whole escape sequence: CSI, OSC (also ended by BEL), another control string (DCS, APC,
 * SOS, PM), or a short one such as `ESC 7`. CAN and SUB cancel a string and an ESC that is
 * not part of ST ends it, before that ESC.
 */
const SEQUENCE =
  // biome-ignore lint/suspicious/noControlCharactersInRegex: escape sequences are what it matches
  /\x1b(?:\[[ -?]*[@-~]|\][^\x07\x18\x1a\x1b]*(?:[\x07\x18\x1a]|\x1b\\|(?=\x1b))|[P_X^][^\x18\x1a\x1b]*(?:[\x18\x1a]|\x1b\\|(?=\x1b))|[ -/]*[0-Z\\`-~])/y;

/**
 * The end of `text`, at most `limit` characters. If the cut falls inside an escape sequence
 * or a surrogate pair, all of it is dropped. `text` must not start inside a sequence, which
 * holds when it is an earlier result with output added. A sequence that has not ended yet is
 * cut in place.
 */
export function trimScrollback(text: string, limit: number): string {
  let cut = text.length - limit;
  if (cut <= 0) return text;
  // The last ESC being dropped decides: a sequence before it has ended.
  const esc = text.lastIndexOf('\x1b', cut - 1);
  if (esc >= 0) {
    SEQUENCE.lastIndex = esc;
    if (SEQUENCE.test(text)) cut = Math.max(cut, SEQUENCE.lastIndex);
  }
  const first = text.charCodeAt(cut);
  if (first >= 0xdc00 && first <= 0xdfff) cut++;
  return text.slice(cut);
}
