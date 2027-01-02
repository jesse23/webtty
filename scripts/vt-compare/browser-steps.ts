// What the page goes through on each engine: output, keys, the mouse and new window sizes
// (constants, ADR 079). To add a step, write it here; after each one both pages are compared:
// the picture, the title, and what was sent to the shell.

import fs from 'node:fs';
import path from 'node:path';
import type { Page } from './page-input';

const FIXTURES = path.resolve(import.meta.dir, '../../src/client/test-support/fixtures');
const recorded = (name: string) => fs.readFileSync(path.join(FIXTURES, `${name}.bin`), 'utf8');

const PROMPT = '\x1b]133;D;0\x07\x1b]133;A\x07~ $ \x1b]133;B\x07';
const LINES = Array.from({ length: 200 }, (_, i) => `line ${i + 1} of the output\r\n`).join('');

export const STEPS: readonly (readonly [name: string, run: (page: Page) => unknown])[] = [
  ['a prompt', (p) => p.output(`\x1b]2;a title\x07${PROMPT}`)],
  ['keys', (p) => p.keys('ls -l')],
  ['Enter and arrows', (p) => p.press('Enter', 'ArrowUp', 'Home', 'Tab', 'Escape')],
  ['output with colours', (p) => p.output(`\r\n${recorded('sgr')}`)],
  ['Unicode', (p) => p.output(recorded('uni'))],
  ['a git diff', (p) => p.output(recorded('gitdiff'))],
  // Up to where the recorded programs leave the other screen
  ['vim', (p) => p.output(recorded('vim').split('\x1b[?1049l')[0])],
  ['its cursor', (p) => p.output('\x1b[?25h\x1b[2 q\x1b[5;10H')],
  ['the shell after vim', (p) => p.output(`\x1b[?1049l\x1b[!p\x1b[m\r\n${PROMPT}`)],
  ['many lines', (p) => p.output(`\x1b]133;C\x07\r\n${LINES}${PROMPT}`)],
  ['the wheel up', (p) => p.wheel(-900)],
  ['a word selected', (p) => p.click(100, 200, 2)],
  ['a selection by drag', (p) => p.drag([60, 120], [300, 260])],
  ['the wheel down', (p) => p.wheel(5000)],
  ['a narrower window', (p) => p.size(560, 600)],
  ['a wider window', (p) => p.size(1200, 760)],
  ['Ctrl+L', (p) => p.output(`\x1b[H\x1b[2J${PROMPT}`)],
  ['the text before Ctrl+L', (p) => p.wheel(-400)],
  ['back at the prompt', (p) => p.wheel(5000)],
  ['arrows for a program', (p) => p.after('\x1b[?1h\x1b=', () => p.press('ArrowUp', 'Home'))],
  ['a click for a program', (p) => p.after('\x1b[?1002h\x1b[?1006h', () => p.click(200, 150, 1))],
  ['a drag for the program', (p) => p.drag([60, 120], [300, 260])],
  [
    'a paste for a program',
    (p) => p.after('\x1b[?1002l\x1b[?1006l\x1b[?2004h', () => p.paste('one\ntwo')),
  ],
  ['a question', (p) => p.output('\x1b[6n\x1b[c\x1b]11;?\x07')],
  [
    'a link, an underline and a bar',
    (p) =>
      p.output('\r\n\x1b]8;;http://a.b/c\x07link\x1b]8;;\x07 \x1b[4:3;58;5;9mcurl\x1b[m\x1b[6 q'),
  ],
];
