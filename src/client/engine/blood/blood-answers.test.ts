// What a hostile file can make the terminal type at the prompt, and make it keep: both engines
// get the same sequences, and no answer may hold text that came from the output.

import { describe, expect, test } from 'bun:test';
import { askBoth } from '../../test-support/engine-pair';
import { EVIL, FORMS, QUESTIONS } from '../../test-support/hostile';
import type { EngineTerminal } from '../engine-types';

function ask(term: EngineTerminal, bytes: string): string {
  term.write(bytes);
  return term.readResponse() ?? '';
}

describe('answers never carry text from the output', () => {
  const ends = { 'as they are': '', 'after other output': `${EVIL}\r\n` };
  for (const [when, before] of Object.entries(ends)) {
    test.each(Object.entries(QUESTIONS))(`%s, ${when}`, async (_, question) => {
      const { blood, ghostty } = await askBoth((term) => ask(term, before + question));
      for (const answer of [blood, ghostty]) {
        for (const form of FORMS) expect(answer).not.toContain(form);
        expect(answer).not.toMatch(/\$\(|`|evil\)/);
      }
    });
  }

  test('an answer holds printable ASCII between its escapes, and no line break', async () => {
    const { blood } = await askBoth((term) => ask(term, Object.values(QUESTIONS).join('')));
    expect(blood.replaceAll('\x1b', '').replaceAll('\x07', '')).toMatch(/^[ -~]+$/);
  });
});

describe('what webtty does not do is not claimed', () => {
  const claims = ['Kitty images', 'glyphs', 'program status', 'OSC 5522', 'XTGETTCAP'];
  test.each(claims)('%s: the answers are those of Ghostty', async (what) => {
    const { blood, ghostty } = await askBoth((term) => ask(term, QUESTIONS[what]));
    expect(blood).toBe(ghostty);
  });
});

describe('what the output can make the terminal keep', () => {
  const LENGTHS = [1023, 1024, 1025, 2047, 2048, 20_000];

  test.each(LENGTHS)('a title of %d bytes', async (length) => {
    for (const text of ['a'.repeat(length), `${'a'.repeat(1023)}é`.padEnd(length - 1, 'b')]) {
      const { blood, ghostty } = await askBoth((term) => {
        term.write(`\x1b]2;${text}\x07`);
        return term.readEffects().title;
      });
      expect(blood).toBe(ghostty);
    }
  });

  test.each(LENGTHS)('a notification of %d bytes', async (length) => {
    const { blood, ghostty } = await askBoth((term) => {
      term.write(`\x1b]9;${'a'.repeat(length)}\x07`);
      return term.readEffects().notifications;
    });
    expect(blood).toEqual(ghostty);
  });

  test.each(LENGTHS)('a link of %d bytes', async (length) => {
    const { blood, ghostty } = await askBoth((term) => {
      term.write(`\x1b]8;;${'a'.repeat(length - 1)}\x07x`);
      return term.linkAt(term.getScrollbackLength() + 0, 0);
    });
    expect(blood).toBe(ghostty);
  });

  test('the last title and clipboard text of a long replay', async () => {
    const prompt =
      '\x1b]133;A\x07\x1b]7;file:///\x07$ \x1b]133;B\x07\x1b]133;C\x07\x1b]133;D;0\x07\x07';
    const { blood, ghostty } = await askBoth((term) => {
      term.write(`${prompt.repeat(1000)}\x1b]2;last\x07\x1b]52;c;aGk=\x07`);
      return term.readEffects();
    });
    expect(blood).toEqual(ghostty);
  });
});
