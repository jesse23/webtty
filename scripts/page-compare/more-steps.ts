// What the page does on top of the engine: links, text from an input method, the mouse of a
// program, find, the scrollbar, the program's colours and the font size (constants, ADR 084).
// The comparison with webtty 2 has steps of its own (vt-compare/browser-steps.ts), which are run
// here too. To add a step, write it here. Each has to show or send something.

import { ALT, CTRL, META, SHIFT } from '../vt-compare/page-input';
import type { Step } from '../vt-compare/page-run';

const LINES = Array.from(
  { length: 120 },
  (_, i) =>
    `row ${i + 1} see https://example.org/a?b=${i} and (http://x.y/z). \u4e2d\u6587 wide\r\n`,
).join('');
const OSC_8_LINK =
  '\x1b7\x1b[H\x1b]8;;https://blood.example/x\x07an OSC 8 link\x1b]8;;\x07\x1b[K\x1b8';
// Places in a page of 900 x 600 that are right for the letters of any system
const ON_URL = [150, 200] as const;
const ON_OSC_8_LINK = [50, 7] as const;
const SCROLLBAR_X = 892;
// 40 columns of emoji, so that 400 pixels are in the first half of the URL for any letters
const URL_AFTER_EMOJI = `${'\u{1f600}'.repeat(20)}https://blood.example/a/rather/long/path`;
const ON_URL_AFTER_EMOJI = [400, 7] as const;

export const MORE_STEPS: readonly Step[] = [
  ['rows with links and wide text', (p) => p.output(`${LINES}$ ${OSC_8_LINK}`)],
  ['the mouse on a URL', (p) => p.move([30, 200], ON_URL)],
  [
    'its pointer',
    async (p) => {
      const at = `document.elementFromPoint(${ON_URL.join()})`;
      await p.eval(`document.title = 'the pointer is ' + getComputedStyle(${at}).cursor`);
    },
  ],
  ['the mouse beside it', (p) => p.move([30, 200], [20, 201])],
  ['the mouse on an OSC 8 link', (p) => p.move([30, 7], ON_OSC_8_LINK)],
  ['text of an input method', (p) => p.compose('\u306b\u307b')],
  ['the text handed over', (p) => p.insert('\u65e5\u672c')],
  ['a word of a phone keyboard', (p) => p.insert('word ')],
  [
    'keys with Ctrl, Alt and Shift',
    async (p) => {
      await p.chord('c', CTRL);
      await p.chord('ArrowLeft', ALT);
      await p.chord('ArrowRight', CTRL);
      await p.chord('Tab', SHIFT);
      await p.chord('Enter', SHIFT);
      await p.chord('PageUp', CTRL);
      await p.chord('b', ALT);
      await p.chord('[', CTRL);
      await p.chord(' ', CTRL);
      await p.chord('End', SHIFT);
    },
  ],
  ['keys with a name', (p) => p.press('Backspace', 'Delete', 'F1', 'F5', 'F12')],
  ['letters that are not ASCII', (p) => p.keys('\u00e9\u00df@')],
  ['the wheel up by a part of a row', (p) => p.wheel(-37)],
  ['the wheel up far', (p) => p.wheel(-700)],
  ['a row selected', (p) => p.click(150, 220, 3)],
  ['a selection over wide text', (p) => p.drag([330, 100], [420, 160])],
  [
    'a right click, and what the menu would copy',
    async (p) => {
      await p.click(200, 250, 1, { button: 'right' });
      await p.eval(`document.title = 'copies ' + document.activeElement.value`);
    },
  ],
  [
    'a second right click, and what the menu would copy',
    async (p) => {
      await p.click(210, 260, 1, { button: 'right' });
      await p.eval(`document.title = 'then ' + document.activeElement.value`);
    },
  ],
  ['a title after it', (p) => p.output('\x1b]2;rows\x07')],
  ['the scrollbar dragged', (p) => p.drag([SCROLLBAR_X, 300], [SCROLLBAR_X, 150])],
  [
    'output while scrolled back',
    async (p) => {
      await p.output('\r\nmore\r\nand more\r\n');
      // The rows stay where they are, so only the scrollbar tells that there are more
      await p.wheel(37);
    },
  ],
  [
    'the tab shown again while an update is held',
    async (p) => {
      // Nothing else paints until the update ends
      await p.output('\x1b[?2026h');
      await p.eval(`document.dispatchEvent(new Event('visibilitychange'))`);
      await p.eval(`document.title = 'shown again'`);
    },
  ],
  ['the end of the update', (p) => p.output('\x1b[?2026l\x1b]2;after it\x07')],
  ['a key, which goes to the bottom', (p) => p.keys('q')],
  [
    'find',
    async (p) => {
      await p.chord('f', p.mac ? META : CTRL | SHIFT);
      await p.insert('row 11');
      // The caret of the field blinks
      await p.eval(`document.activeElement.style.caretColor = 'transparent'`);
      // It searches a moment after the last letter
      await p.until(`document.body.innerText.includes('0/11')`);
    },
  ],
  [
    'the match before',
    async (p) => {
      await p.press('Enter');
      await p.until(`document.body.innerText.includes('1/11')`);
    },
  ],
  ['find closed', (p) => p.press('Escape')],
  [
    'colours that a program sets',
    (p) =>
      p.output(
        '\x1b]11;#203040\x07\x1b]10;#ffeecc\x07\x1b]12;#ff8800\x07\x1b[2 q coloured \x1b[7mreverse' +
          '\x1b[m \x1b[2mfaint\x1b[m \x1b[1;3mbold italic\x1b[m \x1b[9mstrike\x1b[m',
      ),
  ],
  [
    'shapes, accents and emoji',
    (p) =>
      p.output(
        '\r\n\ue0b0\ue0b1\ue0b2\ue0b3\ue0b4\ue0b6\ue0b8\ue0ba\ue0bc\ue0be ' +
          '\u2580\u2584\u2588\u258c\u2590\u2591\u2592\u2593\u2596\u259a e\u0301 ' +
          '\u{1f44d}\u{1f3fd} \u{1f468}\u200d\u{1f469}\u200d\u{1f467} \u0939\u093f',
      ),
  ],
  [
    'an update that is held until its end',
    async (p) => {
      await p.output('\x1b[?2026h\x1b[1;1Hheld');
      await p.output(' and shown\x1b[?2026l');
    },
  ],
  ['the screen in reverse', (p) => p.output('\x1b[?5h')],
  [
    'the screen and the colours back',
    (p) => p.output('\x1b[?5l\x1b]110\x07\x1b]111\x07\x1b]112\x07\x1b[4 q'),
  ],
  [
    'the mouse moved for a program',
    (p) => p.after('\x1b[?1003h\x1b[?1006h', () => p.move([100, 100], [140, 100], [141, 100])),
  ],
  [
    'the middle button with Ctrl for the program',
    (p) => p.click(141, 100, 1, { button: 'middle', held: CTRL }),
  ],
  ['the wheel for the program', (p) => p.wheel(120)],
  ['a selection with Shift beside it', (p) => p.drag([60, 120], [260, 180], { held: SHIFT })],
  [
    'the focus lost and back, for a program',
    (p) =>
      p.after('\x1b[?1003l\x1b[?1006l\x1b[?1004h', async () => {
        await p.eval('document.activeElement.blur()');
        await p.eval(`document.querySelector('#terminal').focus()`);
      }),
  ],
  [
    'the wheel in a program of the whole screen',
    (p) => p.after('\x1b[?1004l\x1b[?1049h\x1b[Hpager', () => p.wheel(-120)),
  ],
  ['the shell after it', (p) => p.output('\x1b[?1049l')],
  [
    'a larger font',
    async (p) => {
      await p.chord('=', p.mac ? META : CTRL);
      await p.chord('=', p.mac ? META : CTRL);
    },
  ],
  ['the font back', (p) => p.chord('0', p.mac ? META : CTRL)],
  ['a URL after emoji', (p) => p.output(`\x1b[H\x1b[2J${URL_AFTER_EMOJI}`)],
  ['the mouse on the start of it', (p) => p.move([30, 200], ON_URL_AFTER_EMOJI)],
  [
    'a URL copied and pasted',
    async (p) => {
      await p.drag([400, 7], [500, 7]);
      await p.copyAndPaste();
    },
  ],
];

/** On an address where the browser has no clipboard API. */
export const PLAIN_HTTP_STEPS: readonly Step[] = [
  ['text over plain http', (p) => p.output('copied without the clipboard API')],
  [
    'it copied and pasted',
    async (p) => {
      await p.drag([3, 7], [200, 7]);
      await p.copyAndPaste();
      await p.eval(`document.title = 'the clipboard API is ' + typeof navigator.clipboard`);
    },
  ],
];
