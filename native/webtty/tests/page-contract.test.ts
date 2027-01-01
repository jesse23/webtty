// What the native server sends, read by the page's own code: the two have to agree on which
// queries the engine answers (ADR 076), on what is stored in place of an image (ADR 072) and on
// the sizes at the start of a replay (ADR 077).
import {
  afterAll,
  afterEach,
  beforeAll,
  describe,
  expect,
  setDefaultTimeout,
  test,
} from 'bun:test';
import fs from 'node:fs';
import path from 'node:path';
import { CLOSE_CODE } from '../../../src/client/connection/close-codes';
import { REPLAY_PIECE } from '../../../src/client/connection/replay-window';
import { SizedReplay } from '../../../src/client/connection/sized-replay';
import {
  apc,
  b64,
  closeHarnesses,
  flush,
  graphicsHarness,
  pngHeader,
  zeros,
} from '../../../src/client/features/kitty/graphics/test-support/graphics-harness';
import {
  ApcSplitter,
  MAX_APC_BYTES,
} from '../../../src/client/features/kitty/protocol/apc-splitter';
import { rowText } from '../../../src/client/vendor/tests/support/terminal-text';
import { loadEngine } from '../../../src/client/vendor/tests/support/wasm';
import { type Running, ready, startServer, tempHome, until } from './servers';
import { Client, open, SHELL } from './terminals';

setDefaultTimeout(30000);
afterEach(closeHarnesses);

const ST = '\x1b\\';

/** Queries that the other tabs are not sent, and whether the engine has an answer (ADR 079). */
const QUERIES: [query: string, answered: boolean][] = [
  ['\x1bZ', false],
  ['\x1b[c', true],
  ['\x1b[0c', true],
  ['\x1b[>c', true],
  ['\x1b[>0c', true],
  ['\x1b[=c', false],
  ['\x1b[>q', true],
  ['\x1b[>0q', true],
  ['\x1b[5n', true],
  ['\x1b[6n', true],
  ['\x1b[?2026$p', true],
  ['\x1b[4$p', true],
  ['\x1b[14t', true],
  ['\x1b[16t', true],
  ['\x1b[18t', true],
  [`\x1bP$qm${ST}`, true],
  [`\x1b]10;?${ST}`, true],
  ['\x1b]11;?\x07', true],
  [`\x1b]10;?;?${ST}`, true],
  [`\x1b]4;1;?${ST}`, true],
  [`\x1b]4;1;?;2;?${ST}`, true],
  [`\x1b]21;foreground=?${ST}`, true],
  [`\x1b]5522;type=read;${ST}`, true],
  ['\x1b[?15n', false],
];

const raw = (keys: string, w: number, h: number) =>
  apc(`a=T,f=24,s=${w},v=${h}${keys}`, zeros(w * h * 3));
const PNG = b64(pngHeader(30, 50));

const IMAGES: [name: string, output: string][] = [
  ['raw pixels', raw('', 25, 65)],
  ['cells', raw(',c=5,r=6', 25, 65)],
  ['columns only', raw(',c=5', 25, 65)],
  ['rows only', raw(',r=6', 25, 65)],
  ['zero cells', raw(',c=0,r=0', 25, 65)],
  ['a source rectangle', raw(',x=3,y=4,w=11,h=50', 25, 65)],
  ['a source offset', raw(',x=12,y=30', 25, 65)],
  ['C=1', raw(',C=1', 25, 65)],
  ['an id that asks for a reply', raw(',i=5', 25, 65)],
  ['a PNG in chunks', apc('a=T,f=100,m=1', PNG) + apc('m=0')],
  ['a refused medium', apc('a=T,t=f,f=100', PNG)],
  ['a refused compressed PNG', apc('a=T,f=100,o=z', PNG)],
];

/** A 60 x 80 px logo, 6 x 4 cells, then its info lines from the logo's first row down. */
const LOGO = ['$ info\r\n', raw('', 60, 80), '\x1b[3A\r\x1b[8Cone\r\n\x1b[8Ctwo\r\n\r\n\r\n$ '];

describe.skipIf(!ready)('the page reads what the native server sends', () => {
  let s: Running;
  let shellHome: string;
  beforeAll(async () => {
    shellHome = tempHome();
    const shell = path.join(shellHome, 'shell');
    fs.writeFileSync(shell, SHELL, { mode: 0o755 });
    s = await startServer('native', JSON.stringify({ shell }));
  });
  afterAll(async () => {
    await s.stop();
    fs.rmSync(shellHome, { recursive: true, force: true });
  });

  let files = 0;
  /** Has the shell print `data` between two marks; a tab has it when it has the second. */
  const print = (tab: Client, data: string): [from: string, to: string] => {
    const n = files++;
    fs.writeFileSync(path.join(s.home, `f${n}`), `<${n}>${data}</${n}>`);
    tab.ws.send(`cat f${n}\n`);
    return [`<${n}>`, `</${n}>`];
  };
  const between = (text: string, [from, to]: [string, string]) =>
    text.slice(text.indexOf(from) + from.length, text.indexOf(to));

  test('a query goes to one tab, and the engine answers it', async () => {
    const other = await open(s, 'queries');
    const first = new Client(s, '/ws/queries/pty?cols=80&rows=24&flow=1');
    await first.has('READY');
    const engine = await loadEngine();
    for (const [query, answered] of QUERIES) {
      const marks = print(first, `a${query}b`);
      await Promise.all([first.has(marks[1]), other.has(marks[1])]);
      expect([query, between(first.text, marks)]).toEqual([query, `a${query}b`]);
      expect([query, between(other.text, marks)]).toEqual([query, 'ab']);
      const term = engine.createTerminal(80, 24);
      term.setCellPixelSize(9, 18);
      term.write(query);
      expect([query, term.readResponse() !== null]).toEqual([query, answered]);
      term.free();
    }
    await Promise.all([first.close(), other.close()]);
  });

  test('a stored image moves the cursor as it did live, draws nothing and answers nothing', async () => {
    const tab = await open(s, 'images');
    const marks = IMAGES.map(([, output]) => print(tab, `before${output}after`));
    await tab.has(marks[marks.length - 1][1]);
    const later = new Client(s, '/ws/images/pty?cols=80&rows=24&flow=1');
    await later.has(marks[marks.length - 1][1]);
    for (const [i, [name, output]] of IMAGES.entries()) {
      const [sent, stored] = [tab, later].map((t) => between(t.text, marks[i]));
      expect([name, sent]).toEqual([name, `before${output}after`]);
      expect(stored.length).toBeLessThan(100);
      for (const [cell, dpr] of [
        [{ width: 10, height: 20 }, 1],
        [{ width: 8.4, height: 17 }, 2],
        [{ width: 7.2, height: 16.5 }, 1.25],
      ] as const) {
        const live = graphicsHarness({}, cell);
        const replayed = graphicsHarness({}, cell);
        live.win.devicePixelRatio = dpr;
        replayed.win.devicePixelRatio = dpr;
        live.g.feed(sent);
        replayed.g.feed(stored);
        expect([name, replayed.written.join('')]).toEqual([name, live.written.join('')]);
        await flush();
        expect([name, replayed.sent, replayed.decoder.bitmaps]).toEqual([name, [], []]);
        expect([name, replayed.g.placements.size, replayed.g.images.size]).toEqual([name, 0, 0]);
      }
    }
    await Promise.all([tab.close(), later.close()]);
  });

  test('text drawn beside an image lands on the same rows after a replay', async () => {
    const tab = await open(s, 'logo');
    const marks = LOGO.map((part) => print(tab, part));
    await tab.has(marks[2][1]);
    const later = new Client(s, '/ws/logo/pty?cols=80&rows=24&flow=1');
    await later.has(marks[2][1]);
    const engine = await loadEngine();
    const screenOf = (chunks: string[]): string[] => {
      const vt = engine.createTerminal(40, 10);
      const { g, written, cursor } = graphicsHarness();
      for (const chunk of chunks) {
        Object.assign(cursor, vt.getCursor());
        g.feed(chunk);
        vt.write(written.splice(0).join(''));
        vt.update();
      }
      const rows = Array.from({ length: 10 }, (_, y) => rowText(vt, y));
      vt.free();
      return rows;
    };
    const live = screenOf(marks.map((m) => between(tab.text, m)));
    expect(live.slice(0, 6)).toEqual(['$ info', '        one', '        two', '', '', '$']);
    expect(screenOf(marks.map((m) => between(later.text, m)))).toEqual(live);
    await Promise.all([tab.close(), later.close()]);
  });

  /** The text the page hands to its terminal for `stream`. */
  const printed = (...stream: string[]): string => {
    const splitter = new ApcSplitter();
    return stream
      .flatMap((data) => splitter.feed(data))
      .map((segment) => (segment.type === 'text' ? segment.text : ''))
      .join('');
  };

  test('a tab that joins anywhere in the output prints what one that was there did', async () => {
    const pieces = [
      'text ',
      'é\u{1f600}\r\n',
      '\x1b[31m',
      '\x1b]0;t\x07',
      '\x1b',
      '\x18',
      ST,
      `\x1b_note${ST}`,
      '\x1b_Gi=1,a=T;QUJD',
      '\x1b_Gm=1;QUJD',
      `\x1b_Ga=T,f=24,s=9,v=9;QUJD${ST}`,
      `\x1b_Ga=p,i=1${ST}`,
      '\x1b_Gi=1;QUJD\x1b[31m',
      `\x1b_Gi=1;QU\r\nJD${ST}`,
      `\x9fGi=1;AA\x9c`,
    ];
    // The same each time, so a failure repeats
    let seed = 72;
    const random = (n: number): number => {
      seed = (seed * 1103515245 + 12345) % 2 ** 31;
      return Math.floor((seed / 2 ** 31) * n);
    };
    const first = await open(s, 'join');
    for (let round = 0; round < 60; round++) {
      const output = [...Array.from({ length: 8 }, () => pieces[random(pieces.length)]).join('')];
      const at = random(output.length + 1);
      const from = first.text.length;
      const start = output.slice(0, at).join('');
      fs.writeFileSync(path.join(s.home, 'start'), start);
      // CAN and ST end whatever the output left open
      fs.writeFileSync(
        path.join(s.home, 'rest'),
        `${output.slice(at).join('')}\x18${ST}<${round}>`,
      );
      first.ws.send('cat start\n');
      await until(() => first.text.length >= from + start.length);
      const joined = new Client(s, '/ws/join/pty?cols=80&rows=24&flow=1');
      await joined.has('READY');
      first.ws.send('cat rest\n');
      await Promise.all([first, joined].map((tab) => tab.has(`<${round}>`)));
      const all = first.messages.join('');
      const where = [round, output.join(''), at];
      expect([...where, printed(...joined.messages)]).toEqual([...where, printed(all)]);
      // Only what arrived after it joined can hold image data
      expect(joined.messages[0]).not.toContain('QUJD');
      await joined.close();
    }
    await first.close();
  });

  test('a replay is written part by part at the sizes the server names', async () => {
    const tab = await open(s, 'sizes');
    tab.ws.send("stty size; printf 'ONE'\n");
    await tab.has('ONE');
    tab.ws.send(JSON.stringify({ type: 'resize', cols: 100, rows: 30 }));
    tab.ws.send("stty size; printf 'TWO'\n");
    await tab.has('TWO');
    const later = new Client(s, '/ws/sizes/pty?cols=90&rows=20&flow=1&sizes=1');
    await until(() => later.text.includes('TWO'));
    const log: string[] = [];
    const replay = new SizedReplay({
      resize: (cols, rows) => log.push(`${cols}x${rows}`),
      restore: () => log.push('restore'),
      keepView: (writes) => writes(),
    });
    replay.connected();
    for (const message of later.messages)
      if (!replay.holds(message)) replay.write(message, (data) => log.push(data));
    expect(log[0]).toBe('80x24');
    expect(log[1].endsWith('READY24 80\nONE')).toBe(true);
    expect(log.slice(2)).toEqual(['100x30', '30 100\nTWO', 'restore']);
    await Promise.all([tab.close(), later.close()]);
  });

  test('the close codes are those the page acts on', async () => {
    const own = await startServer(
      'native',
      JSON.stringify({ shell: path.join(shellHome, 'shell') }),
    );
    const [kept, ended, slow] = await Promise.all(['a', 'b', 'c'].map((id) => open(own, id)));
    ended.ws.send('exit\n');
    expect((await ended.closed())[0]).toBe(CLOSE_CODE.SESSION_GONE);
    // Another tab takes the output, so the shell does not wait for this one
    slow.acks = false;
    const reader = new Client(own, '/ws/c/pty?cols=80&rows=24&flow=1');
    await reader.has('READY');
    reader.ws.send('yes 0123456789 | head -c 24000000\n');
    expect((await slow.closed(20000))[0]).toBe(CLOSE_CODE.FELL_BEHIND);
    await fetch(`${own.base}/api/server/stop`, { method: 'POST' });
    expect((await kept.closed())[0]).toBe(CLOSE_CODE.SERVER_STOPPED);
    await own.stop();
  });
});

test.each([
  ['a graphics command is given up', 'images.blood', 'MAX_COMMAND', MAX_APC_BYTES],
  ['a replay is cut into pieces', 'sessions.blood', 'CHUNK', REPLAY_PIECE],
])('%s at the size the page expects', (_name, file, constant, size) => {
  const source = fs.readFileSync(path.join(import.meta.dirname, '..', file), 'utf8');
  expect(Number(source.match(new RegExp(`const ${constant}: u64 = (\\d+)`))?.[1])).toBe(size);
});
