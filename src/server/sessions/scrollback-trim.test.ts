// Tests for trimScrollback: the limit, and that the kept text never starts inside an escape
// sequence or a surrogate pair, wherever the cut falls (ADR 072).
import { describe, expect, test } from 'bun:test';
import { trimScrollback } from './scrollback-trim';

/** Pieces that must be kept or dropped whole. */
const PIECES = [
  ...'plain',
  '\x1b[31m',
  'r',
  '\x1b[38;2;1;2;3m',
  '\x1b[?2004h',
  '\x1b[2 q',
  '\x1b[@',
  '\x1b]0;a title\x07',
  '\x1b]8;;http://x\x1b\\',
  ...'link',
  '\x1bP1$r0m\x1b\\',
  '\x1b_note\x1b\\',
  '\x1b]cancelled\x18',
  '\x1b^ended by the next',
  '\x1b7',
  '\x1b(B',
  '\x1b\\',
  '\u{1f600}',
  '\r',
  '\n',
  'é',
  '\x1bPcancelled\x1a',
  ...'end',
];
const TEXT = PIECES.join('');

/** The longest run of whole pieces at the end that fits in `limit` characters. */
function wholePieces(limit: number): string {
  let out = '';
  for (const piece of [...PIECES].reverse()) {
    if (piece.length + out.length > limit) break;
    out = piece + out;
  }
  return out;
}

describe('trimScrollback', () => {
  test('returns text within the limit as it is', () => {
    expect(trimScrollback('abc', 3)).toBe('abc');
    expect(trimScrollback('', 3)).toBe('');
  });

  test('keeps exactly the last characters of plain text', () => {
    expect(trimScrollback('0123456789', 4)).toBe('6789');
    expect(trimScrollback('0123456789', 0)).toBe('');
  });

  test('drops a piece whole wherever the cut falls in it', () => {
    for (let limit = 0; limit <= TEXT.length; limit++) {
      expect([limit, trimScrollback(TEXT, limit)]).toEqual([limit, wholePieces(limit)]);
    }
  });

  test('gives the same when the text arrives a character at a time', () => {
    for (const limit of [30, 60, 90]) {
      let kept = '';
      for (let i = 0; i < TEXT.length; i++) kept = trimScrollback(kept + TEXT[i], limit);
      expect(kept).toBe(wholePieces(limit));
    }
  });

  test('cuts a sequence that has not ended, or is not one, in place', () => {
    expect(trimScrollback('\x1b]52;c;AAAAAAAA', 4)).toBe('AAAA');
    expect(trimScrollback('ab\x1b[3\x011m', 2)).toBe('1m');
  });
});
