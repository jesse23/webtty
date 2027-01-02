// What the wrapper does in the place of pkg/vt (ADR 079): each as Ghostty does it, and the
// same wherever the output is cut.
import { describe, expect, test } from 'bun:test';
import type { EngineTerminal } from '../engine-types';
import { askBoth } from '../../test-support/engine-pair';
import { viewportCells } from '../../test-support/engine-rows';
import { loadEngine } from '../../test-support/wasm';

const b64 = (text: string) => Buffer.from(text).toString('base64');
const copy = (text: string, end = '\x07') => `\x1b]52;c;${text}${end}`;
const long = b64('0123456789'.repeat(6000));

function rows(term: EngineTerminal): string[] {
  return viewportCells(term)
    .reduce<string[]>((all, cell, i) => {
      const y = Math.floor(i / term.cols);
      all[y] = (all[y] ?? '') + String.fromCodePoint(cell.codepoint || 32);
      return all;
    }, [])
    .map((row) => row.trimEnd());
}

/** Everything that `outputs` made the terminal say and show, one write for each of them. */
const said = (outputs: readonly string[]) => (term: EngineTerminal) => {
  term.setCellPixelSize(10, 20);
  const effects = outputs.map((output) => {
    term.write(output);
    const reply = term.hasResponse() ? term.readResponse() : null;
    return { ...term.readEffects(), reply };
  });
  return { effects, rows: rows(term), cursor: term.getCursor(), above: term.getScrollbackLength() };
};

const OUTPUTS: Record<string, string> = {
  'a long clipboard write': `${copy(long)}after`,
  'a long one that ends in ST': `${copy(long, '\x1b\\')}after`,
  'a long one without padding': `${copy(b64('x'.repeat(50000)).replace(/=+$/, ''))}after`,
  'a long one with a wrong byte at the end': `${copy(`${long}!AAA`)}after`,
  'a long one that is broken off, and another': `${copy(long, '\x18')}${copy(b64('two'))}`,
  'a long one that another sequence breaks off': `${copy(long, '\x1b[31m')}${copy(b64('two'))}`,
  'two long ones': copy(long) + copy(b64('b'.repeat(40000))),
  'a short one without padding': copy('aGk'),
  'one with a single byte too many': copy('aGkha'),
  'a question for the clipboard': copy('?'),
  'more titles than the queue of pkg/vt holds': `${'\x1b]2;t\x07'.repeat(1500)}\x1b]2;last\x07`,
  'a title after many bells': `${'\x07'.repeat(5000)}\x1b]2;last\x07`,
  'more questions than the queue of pkg/vt holds': '\x1b[5n'.repeat(1000),
  'a title over the limit': `\x1b]2;${'t'.repeat(3000)}\x07after`,
  'a cleared screen at a prompt': 'out\r\n\x1b]133;A\x07$ \x1b]133;B\x07ls\x1b[H\x1b[2J',
  'the same with a carriage return inside the sequence':
    'out\r\n\x1b]133;A\x07$ \x1b]133;B\x07ls\x1b[H\x1b[2\rJ',
  'the same with a bell inside the sequence':
    'out\r\n\x1b]133;A\x07$ \x1b]133;B\x07ls\x1b[H\x1b[2\x07J',
  'the size of a cell': '\x1b[16t',
  'a short clipboard write without padding, ended by another sequence': '\x1b]52;c;aGk\x1b[31mx',
  'the screen scrolled away (ED 22)': 'one\r\ntwo\r\nthree\x1b[1;2H\x1b[22Jx',
  'the same in margins and with a background': 'one\r\n\x1b[44m\x1b[2;4r\x1b[3;9Htwo\x1b[22Jx',
  'the same with nothing on the screen': '\x1b[3;3H\x1b[22Jx',
  'the same at the edge of a row': `${'x'.repeat(20)}\x1b[?22Jy`,
  'the other screen with another mode before it': '\x1b[3 q\x1b[?25;1049h\x1b[Hx',
  'the first screen with another mode before it': '\x1b[?47h\x1b[3 q\x1b[?7;47l',
};

describe('the wrapper does as Ghostty does', () => {
  test.each(Object.entries(OUTPUTS))('%s', async (_, output) => {
    const { blood, ghostty } = await askBoth(said([output]));
    expect(blood).toEqual(ghostty);
  });

  test.each(Object.entries(OUTPUTS).filter(([, output]) => output.length < 200))(
    '%s, cut at every byte',
    async (_, output) => {
      for (let at = 1; at < output.length; at++) {
        const { blood, ghostty } = await askBoth(said([output.slice(0, at), output.slice(at)]));
        expect(blood).toEqual(ghostty);
      }
    },
  );
});

describe('the cursor that a program sets', () => {
  const SEQUENCES = ['\x1b[0 q', '\x1b[ q', '\x1b[2 q', '\x1b[6 q', '\x1b[7 q', '\x1b[!p', '\x1bc'];
  const SCREENS = [
    '',
    '\x1b[?1049h',
    '\x1b[?1049h\x1b[2 q\x1b[?1049l',
    '\x1b[?47h\x1b[4 q\x1b[?47l',
  ];
  const looks = SCREENS.flatMap((screen) => SEQUENCES.map((set) => `\x1b[3 q${screen}${set}`));
  test.each(looks.map((look) => [JSON.stringify(look), look]))('%s', async (_, look) => {
    const config = { cursorStyle: 'bar', cursorBlink: true } as const;
    const look2 = (term: EngineTerminal) => {
      for (const byte of look) term.write(byte);
      const { style, blinking } = term.getCursor();
      return { style, blinking };
    };
    const { blood, ghostty } = await askBoth(look2, { config });
    expect(blood).toEqual(ghostty);
  });
});

test.each(['\x1b[3 q\x1b[0 q', '\x1b[2 q\x1b[!p', '\x1b[2 q', '\x1b[1 q', '\x1bc'])(
  'the report of mode 12 says how the cursor looks now: %j',
  async (set) => {
    const ask = (term: EngineTerminal) => {
      term.write(`${set}\x1b[?12$p`);
      return term.readResponse();
    };
    const { blood, ghostty } = await askBoth(ask, { config: { cursorBlink: true } });
    expect(blood).toBe(ghostty);
  },
);

test('text that looks like the end of a sequence stays text', async () => {
  const term = (await loadEngine()).createTerminal(40, 3, {});
  term.write(' quick 2J !p 6t 7h 9l \x1b[1mc');
  expect(rows(term)[0]).toBe(' quick 2J !p 6t 7h 9l c');
});
