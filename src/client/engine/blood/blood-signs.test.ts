// Letters and the signs after them that take a cell of their own in pkg/vt (ADR 079): one cell
// for the client, as in Ghostty, and what is copied is the text as it was printed.
import { describe, expect, test } from 'bun:test';
import { askBoth } from '../../test-support/engine-pair';
import { screenCells, screenText } from '../../test-support/engine-rows';
import { loadEngine } from '../../test-support/wasm';
import type { EngineTerminal } from '../engine-types';

/** Words that take the same room in both engines. */
const WORDS: Record<string, string> = {
  Hindi: 'नमस्ते कि की का कु को कं कः',
  Marathi: 'मराठी र्‍य',
  Bengali: 'লা কি কী কো কৌ',
  Punjabi: 'ਪੰਜਾਬੀ ਕਿ ਕੀ',
  Gujarati: 'ગુજરાતી કિ કો',
  Odia: 'ଓଡ଼ିଆ କି କୋ',
  Tamil: 'தமிழ் கொ கௌ கி',
  Telugu: 'తెలుగు కి కూ',
  Kannada: 'ಕನ್ನಡ ಕಿ ಕೋ',
  Malayalam: 'മലയാളം കി കോ',
  Sinhala: 'සිංහල කි කො ක්‍ෂ',
  Thai: 'ภาษาไทย น้ำ ที่',
  Lao: 'ພາສາລາວ ນ້ຳ ທີ່',
  Khmer: 'ភាសាខ្មែរ កា កើ',
  Burmese: 'မြန်မာ ကို',
  Tibetan: 'བོད་སྐད',
  Arabic: 'العَرَبِيَّة بِسْمِ',
  Hebrew: 'שָׁלוֹם עִבְרִית',
  Javanese: 'ꦗꦮ ꦏꦶ',
  Balinese: 'ᬩᬮᬶ ᬓᬾ ᬓᬵ',
  Sundanese: 'ᮞᮥᮔ᮪ᮓ ᮊᮤ ᮊᮦ',
  'Tai Tham': 'ᨠᩣ ᨠᩮ',
  Cham: 'ꨌꩌ ꨆꨯ ꨆꨱ',
  Meetei: 'ꯃꯤ ꯃꯩ',
};
const SIZE = { cols: 40, rows: 3 };

/** The cells of a row with their texts, and where the cursor stands. */
function rowOf(term: EngineTerminal, y = 0) {
  const line = screenCells(term, y) ?? [];
  return {
    cells: line.map((cell, x) => ({ ...cell, text: screenText(term, y, x) })),
    cursor: term.getCursor(),
  };
}

async function bloodWith(output: string) {
  const term = (await loadEngine()).createTerminal(SIZE.cols, SIZE.rows);
  term.write(output);
  term.update();
  return term;
}

describe('signs are joined to their letter as in Ghostty', () => {
  test.each(Object.entries(WORDS))('%s', async (_, word) => {
    const { blood, ghostty } = await askBoth((term) => {
      term.write(`\x1b[31m${word}\x1b[0m|x`);
      return rowOf(term);
    }, SIZE);
    expect(blood).toEqual(ghostty);
  });

  test('every sign of any script', async () => {
    const segments = new Intl.Segmenter('en', { granularity: 'grapheme' });
    const signs: string[] = [];
    for (let code = 0x900; code < 0x1d200; code++) {
      // No half of a surrogate pair and none of the two that ask for text or emoji
      if (code >> 11 === 0x1b || code >> 1 === 0x7f07) continue;
      const sign = String.fromCodePoint(code);
      if ([...segments.segment(`a${sign}`)].length === 1) signs.push(sign);
    }
    const { blood, ghostty } = await askBoth((term) => {
      return signs.map((sign) => {
        term.write(`\x1b[H\x1b[2Ka${sign}x`);
        return [sign.codePointAt(0)?.toString(16), screenText(term, 0, 0)];
      });
    }, SIZE);
    expect(signs.length).toBeGreaterThan(1000);
    expect(blood).toEqual(ghostty);
  });

  test.each([
    ['a sign on a blank cell', '\x1b[5Cिx'],
    ['a sign at the start of a row', 'िx'],
    ['a sign after a space', 'a िx'],
    ['a letter and its sign in other colours', '\x1b[31mक\x1b[42mी\x1b[0mx'],
    ['a letter that another one replaces', 'कीx\x1b[Hab'],
    ['a link that ends before the sign', '\x1b]8;;https://a.example\x07क\x1b]8;;\x07ीx'],
  ])('%s', async (_, output) => {
    const { blood, ghostty } = await askBoth((term) => {
      term.write(output);
      return rowOf(term);
    }, SIZE);
    expect(blood).toEqual(ghostty);
  });
});

describe('a joined letter', () => {
  test('is as wide as its parts where pkg/vt gives it more room', async () => {
    const term = await bloodWith('क्षिx');
    expect(rowOf(term).cells.slice(0, 4)).toMatchObject([
      { text: 'क्षि', width: 3, grapheme_len: 3 },
      { width: 0, codepoint: 0 },
      { width: 0, codepoint: 0 },
      { text: 'x', width: 1 },
    ]);
  });

  test('loses its sign when something is written over it', async () => {
    const term = await bloodWith('कीx\x1b[1;2Hy');
    expect(rowOf(term).cells.slice(0, 3)).toMatchObject([
      { text: 'क', width: 1 },
      { text: 'y', width: 1 },
      { text: 'x', width: 1 },
    ]);
  });

  test('marks only its own row when the sign comes later', async () => {
    const term = await bloodWith('one\r\nक');
    term.clearDirty();
    term.write('ी');
    expect([0, 1, 2].map((y) => term.isRowDirty(y))).toEqual([false, true, false]);
    expect(rowOf(term, 1).cells[0]).toMatchObject({ text: 'की', width: 2 });
  });

  test('reads the same from the scrollback', async () => {
    const term = await bloodWith(`हिन्दी கொ${'\r\n'.repeat(SIZE.rows)}`);
    expect(term.rowAt(0)?.grapheme(0)).toBe('हि');
    expect(
      term
        .rowAt(0)
        ?.cells?.slice(0, 6)
        .map((cell) => cell.width),
    ).toEqual([2, 0, 3, 0, 0, 1]);
  });
});

describe('what is copied and found', () => {
  const at = (col: number) => ({ row: 0, col });

  test.each(Object.entries(WORDS))('%s, from any cell to any other', async (_, word) => {
    const { blood, ghostty } = await askBoth((term) => {
      term.write(`${word}|x`);
      const end = term.getCursor().x;
      const found: unknown[] = [term.selectLine(at(0))];
      for (let a = 0; a < end; a++) {
        found.push(term.selectWord(at(a)));
        for (let b = a; b < end; b++) found.push([a, b, term.selectionText(at(a), at(b))]);
      }
      return found;
    }, SIZE);
    expect(blood).toEqual(ghostty);
  });

  test('a letter is copied whole from each of its cells', async () => {
    const term = await bloodWith('aक्षिb');
    for (const col of [1, 2, 3]) expect(term.selectionText(at(col), at(col))).toBe('क्षि');
    expect(term.selectionText(at(0), at(4))).toBe('aक्षिb');
  });

  test('text that wraps between a letter and its sign is copied as it was printed', async () => {
    const text = `${'x'.repeat(SIZE.cols - 1)}कीy`;
    const term = await bloodWith(text);
    expect(term.selectionText(at(0), { row: 1, col: 5 })).toBe(text);
  });

  test.each(['की', 'क', 'ी', 'x', 'कीx', 'மி'])('the search for %s', async (needle) => {
    const { blood, ghostty } = await askBoth((term) => {
      term.write('aकीx கி தமிழ் की');
      term.setSearch(needle);
      for (let i = 0; i < 100 && term.searchStep(20); i++);
      return [...term.searchMatches()];
    }, SIZE);
    expect(blood).toEqual(ghostty);
  });
});
