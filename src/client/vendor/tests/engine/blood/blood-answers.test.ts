// What a hostile file can make the terminal type at the prompt, and make it keep: both engines
// get the same sequences, and no answer may hold text that came from the output.

import { describe, expect, test } from 'bun:test';
import type { GhosttyTerminal } from '../../../ghostty-web/engine/engine-types';
import { askBoth } from '../../support/engine-pair';

/** Text that the shell would run. Each way of asking carries it where the sender may write. */
const EVIL = '$(evil)`evil`|evil';
const HEX = Buffer.from(EVIL).toString('hex');
const B64 = Buffer.from(EVIL).toString('base64');
const ST = '\x1b\\';
const FORMS = [EVIL, HEX, HEX.toUpperCase(), B64];

/** Every question that an engine knows, each with the text in all its fields. */
const QUESTIONS: Record<string, string> = {
  'titles, and the report of them': `\x1b]0;${EVIL}\x07\x1b]1;${EVIL}\x07\x1b]2;${EVIL}\x07\x1b[20t\x1b[21t\x1b[22t\x1b[23t`,
  'the folder': `\x1b]7;file://${EVIL}/${EVIL}\x07`,
  'a link': `\x1b]8;id=${EVIL};${EVIL}\x07x\x1b]8;;\x07`,
  'palette colours': `\x1b]4;${EVIL};?\x07\x1b]4;1;${EVIL}\x07\x1b]4;1;?;${EVIL};?\x07\x1b]5;${EVIL};?\x07`,
  'dynamic colours': `\x1b]10;${EVIL}\x07\x1b]10;?;${EVIL};?\x07\x1b]17;?\x07\x1b]104;${EVIL}\x07`,
  'Kitty colours': `\x1b]21;${EVIL}=?;foreground=${EVIL};cursor=?;foreground=?\x07`,
  'the pointer': `\x1b]22;${EVIL}\x07\x1b]22;?${EVIL}\x07\x1b]22;?__current__,${EVIL}\x07`,
  'the font': `\x1b]50;${EVIL}\x07\x1b]50;?${EVIL}\x07\x1b]50;?\x07`,
  'OSC 52 reads': `\x1b]52;c;${B64}\x07\x1b]52;c;?\x07\x1b]52;${EVIL};?\x07\x1b]52;p;?\x07`,
  'text sizes': `\x1b]66;s=${EVIL};${EVIL}\x07`,
  'drag and drop': `\x1b]72;t=q:i=${EVIL};${EVIL}${ST}\x1b]72;t=a:x=${EVIL};${B64}${ST}`,
  'Kitty notifications': `\x1b]99;i=${EVIL}:p=?;${ST}\x1b]99;i=a:a=report:p=body;${EVIL}${ST}\x1b]99;i=${EVIL}:p=alive;${ST}`,
  notifications: `\x1b]9;${EVIL}\x07\x1b]777;notify;${EVIL};${EVIL}\x07`,
  'prompt marks': `\x1b]133;A;${EVIL}\x07\x1b]133;D;${EVIL}\x07`,
  iTerm2: `\x1b]1337;ReportVariable=${B64}\x07\x1b]1337;ReportCellSize\x07\x1b]1337;Capabilities\x07\x1b]1337;SetMark=${EVIL}\x07\x1b]1337;RequestUpload=${EVIL}\x07`,
  contexts: `\x1b]3008;start=${EVIL};type=${EVIL}${ST}`,
  'OSC 5522': `\x1b]5522;type=read:id=${EVIL}:name=${B64}:pw=${B64};${B64}${ST}\x1b]5522;type=write:id=${EVIL}:${EVIL}=${EVIL};${ST}\x1b]5522;type=wdata:id=${EVIL}:mime=${EVIL};${EVIL}${ST}`,
  'program status': `\x1b]7501;?\x07\x1b]7501;?${EVIL}\x07\x1b]7501;state=${EVIL}:title=${B64};${EVIL}\x07`,
  'unknown OSC': `\x1b]4242;${EVIL}\x07\x1b]${EVIL}\x07`,
  XTGETTCAP: `\x1bP+q${HEX}${ST}\x1bP+q544E;${HEX};436F;544e${ST}\x1bP+q${EVIL}${ST}`,
  DECRQSS: `\x1bP$q${EVIL}${ST}\x1bP$qm${EVIL}${ST}\x1bP$qr${ST}\x1bP$qs${ST}\x1bP$q q${ST}\x1bP$q"p${ST}`,
  'other DCS': `\x1bP${EVIL}${ST}\x1bP1000p${EVIL}\r\n%exit ${EVIL}\r\n${ST}\x1bP>|${EVIL}${ST}\x1bP!|${HEX}${ST}\x1bPq${EVIL}${ST}`,
  'Kitty images': `\x1b_Gi=1,a=${EVIL};${EVIL}${ST}\x1b_Gi=${EVIL},a=q;AAAA${ST}\x1b_Gi=1,a=t,t=f;${B64}${ST}\x1b_Gi=2,a=p,I=3;${EVIL}${ST}`,
  glyphs: `\x1b_25a1;s${ST}\x1b_25a1;q;cp=${EVIL}${ST}\x1b_25a1;q;cp=e000;${EVIL}${ST}\x1b_25a1;r;cp=e000;fmt=${EVIL};${B64}${ST}`,
  'other strings': `\x1b^${EVIL}${ST}\x1bX${EVIL}${ST}\x1b_${EVIL}${ST}`,
  'attributes and reports': `${EVIL}\x1b[c\x1b[>c\x1b[=c\x1bZ\x05\x1b[>q\x1b[5n\x1b[6n\x1b[?6n\x1b[?15n\x1b[?25n\x1b[?26n\x1b[?55n\x1b[?62n\x1b[?63;1n\x1b[?75n\x1b[?996n\x1b[x`,
  'modes and sizes': `\x1b[4$p\x1b[?25$p\x1b[?4242$p\x1b[?5522$p\x1b[?9001$p\x1b[14t\x1b[16t\x1b[18t\x1b[19t\x1b[?2048h\x1b[?u\x1b[?4m\x1b[?1;1;0S\x1b[1;1;1;1;5;9*y`,
};

function ask(term: GhosttyTerminal, bytes: string): string {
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
      return term.getHyperlinkUri(0, 0);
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
