import { beforeAll, describe, expect, test } from 'bun:test';
import type { TerminalEngine } from '../../engine/engine-types';
import { EVIL, FORMS, ID_ASKS, QUESTIONS } from '../support/hostile-output';
import { loadEngine } from '../support/wasm';

// What a file that is only shown (`cat`) can make the terminal type at the prompt, and make it
// keep. It is the engine that holds to this; the tests are for its updates.

let vt: TerminalEngine;
beforeAll(async () => {
  vt = await loadEngine();
});

/** What a terminal that was sent `output` types. */
function answer(output: string): string {
  const term = vt.createTerminal(20, 5, {});
  term.write(output);
  const typed = term.readResponse() ?? '';
  term.free();
  return typed;
}

describe('answers never carry text from the output', () => {
  test.each(Object.entries(QUESTIONS))('%s', (_, question) => {
    for (const before of ['', `${EVIL}\r\n`]) {
      const typed = answer(before + question);
      for (const form of FORMS) expect(typed).not.toContain(form);
      expect(typed).not.toMatch(/\$\(|`|evil\)/);
    }
  });

  test('an answer holds printable ASCII between its escapes, and no line break', () => {
    const typed = answer(Object.values(QUESTIONS).join(''));
    expect(typed.replaceAll('\x1b', '').replaceAll('\x07', '')).toMatch(/^[ -~]+$/);
  });

  // The one text that does come back: the id of a Kitty clipboard packet
  test.each(Object.entries(ID_ASKS))('the id of %s loses what a shell would read', (_, ask) => {
    const id = (sent: string) => answer(ask(sent)).split(':id=')[1]?.slice(0, -2);
    expect(id('azAZ09-_+.')).toBe('azAZ09-_+.');
    expect(id('a$(touch$IFS$9x)b')).toBe('atouchIFS9xb');
    expect(id('`x`|y z\'"<>&*!')).toBe('xyz');
    expect(id('aéß世b')).toBe('ab');
    expect(id('$()')).toBeUndefined();
  });
});

describe('what the output can make the terminal keep', () => {
  test.each([1024, 2049, 200_000])('a title, a notification and a link of %d bytes', (length) => {
    const text = 'a'.repeat(length);
    const term = vt.createTerminal(20, 5, {});
    term.write(`\x1b]2;${text}\x07\x1b]9;${text}\x07\x1b]8;;${text}\x07x`);
    const { title, notifications } = term.readEffects();
    const kept = [title, notifications[0]?.body, term.linkAt(term.getScrollbackLength() + 0, 0)];
    for (const one of kept) expect(one ?? '').toBe(length <= 1024 ? text : '');
    term.free();
  });
});
