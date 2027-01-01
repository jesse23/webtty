import { describe, expect, test } from 'bun:test';
import { CASES } from './cases';
import { differences, show } from './differences';
import { allText, enginePair } from './engines';

/** What is known to differ and accepted (ADR 079). A new entry here needs a reason there. */
const KNOWN = [
  'query "\\u001b[>q"', // the terminal's name
  'query "\\u001b[14;2t"', // Ghostty gives no answer
  'query "\\u001b]21;foreground=?\\u001b\\\\"', // four digits for a colour, not two
  'query "\\u001b[?45$p"', // reverse wrap is not in pkg/vt
  'paste "a\\r\\nb"', // one Enter for CRLF, where Ghostty sends two
  'paste "世界\u0085z"', // the control U+0085 is pasted as a space
  'paste "世界\u0085z" bracketed',
  'OSC 9;4', // progress without a state is no notification
  'CSI 0 S', // 0 counts as 1, as in xterm; Ghostty does nothing
  'CSI 0 L',
  'CSI 0 M',
  'CSI 0 P',
  'CSI 0 T', // here xterm and Ghostty agree
  'query "\\u001b[=c"', // questions that no known program asks
  'query "\\u001bZ"',
  'query "\\u001b[?6n"',
  'query "\\u001b[19t"',
  'query "\\u001b[?66$p"',
  'query "\\u001b[?1035$p"',
  'query "\\u001b[?1036$p"',
  'query "\\u001b[?1048$p"',
  'query "\\u001b[2$p"',
  'query "\\u001b[12$p"',
  'colours by number and name',
  'a cleared screen after a long line, made wider', // part of the line is gone
  'a saved cursor below the text, made shorter', // Ghostty moves the cursor
];

describe('the two engines after the same bytes', () => {
  test('differ only where it is known', async () => {
    const found = differences(CASES, await enginePair()).map(({ name }) => name);
    expect(found.sort()).toEqual([...KNOWN].sort());
  });

  test('every case has a name of its own', () => {
    expect(new Set(CASES.map(({ name }) => name)).size).toBe(CASES.length);
  });

  test('a case that differs is reported with both answers', async () => {
    let calls = 0;
    const ask = () => calls++;
    const found = differences([{ name: 'n', input: '', ask }], await enginePair());
    expect(found).toEqual([{ name: 'n', ghostty: '0', blood: '1' }]);
  });
});

describe('show', () => {
  test('makes bytes readable and ignores the order of keys', () => {
    expect(show(Uint8Array.of(27, 91))).toBe('"\\u001b["');
    expect(show({ b: 1, a: [2] })).toBe(show({ a: [2], b: 1 }));
    expect(show(undefined)).toBe('undefined');
  });
});

describe('allText', () => {
  test('reads the scrollback and the screen', async () => {
    for (const term of (await enginePair())(10, 2)) {
      term.write('one\r\ntwo\r\nthree');
      expect(allText(term)).toBe('one\ntwo\nthree');
    }
  });
});
