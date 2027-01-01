// Several tabs on one shell: which of them is asked the terminal queries (ADR 076), and that the
// shell waits for a tab that is behind (ADR 048). Runs on webtty 2 and the native server.
import { afterAll, beforeAll, describe, expect, setDefaultTimeout, test } from 'bun:test';
import fs from 'node:fs';
import path from 'node:path';
import { type Running, ready, startServer, tempHome, until } from './servers';
import { Client, open, SHELL } from './terminals';

setDefaultTimeout(30000);

const ASK = '\x1b[6n';
/** Prints a query and a mark each time the next file appears, so that no tab has to type. */
const ASKING = `i=1; while :; do until [ -e go$i ]; do sleep 0.02; done; printf '\\033[6n<%s>' $i; i=$((i+1)); done\n`;

describe.skipIf(!ready).each(['node', 'native'] as const)('tabs on one shell (%s)', (name) => {
  let s: Running;
  let shellHome: string;
  beforeAll(async () => {
    shellHome = tempHome();
    const shell = path.join(shellHome, 'shell');
    fs.writeFileSync(shell, SHELL, { mode: 0o755 });
    s = await startServer(name, JSON.stringify({ shell }));
  });
  afterAll(async () => {
    await s.stop();
    fs.rmSync(shellHome, { recursive: true, force: true });
  });

  const join = (id: string, query = 'cols=80&rows=24&flow=1') =>
    new Client(s, `/ws/${id}/pty?${query}`);
  const touch = (file: string) => fs.writeFileSync(path.join(s.home, file), '');

  test('the tab opened or typed in last is asked, then the one before it', async () => {
    const tabs: Record<string, Client> = { a: await open(s, 'ask') };
    let step = 0;
    /** The open tabs that the next query is sent to. */
    const asked = async () => {
      step++;
      const from = Object.entries(tabs).map(([id, tab]) => [id, tab, tab.text.length] as const);
      touch(`go${step}`);
      await Promise.all(from.map(([, tab]) => tab.has(`<${step}>`)));
      return from.filter(([, tab, at]) => tab.text.slice(at).includes(ASK)).map(([id]) => id);
    };
    /** The server hears of a key or a closed tab a moment later, so this asks until it has. */
    const expectAsked = async (...ids: string[]) => {
      let last: string[] = [];
      const end = Date.now() + 5000;
      do last = await asked();
      while (last.join() !== ids.join() && Date.now() < end);
      expect(last).toEqual(ids);
    };
    const add = async (id: string, query?: string) => {
      const tab = join('ask', query);
      await tab.has('READY');
      tabs[id] = tab;
    };
    const close = async (id: string) => {
      await tabs[id].close();
      delete tabs[id];
    };

    tabs.a.ws.send(ASKING);
    await expectAsked('a');
    await add('b');
    await expectAsked('b');
    tabs.a.ws.send('\n');
    await expectAsked('a');
    await add('c');
    await expectAsked('c');
    tabs.a.ws.send('\n');
    await expectAsked('a');
    await close('b');
    await close('a');
    await expectAsked('c');
    // A client that sends no acknowledgements gets the output as it is, and is never the one
    await add('script', 'cols=80&rows=24');
    tabs.script.ws.send('\n');
    await expectAsked('c', 'script');
    await close('c');
    await expectAsked('script');
    await close('script');
  });

  test('a tab typed in while a query is half sent gets its start', async () => {
    const a = await open(s, 'half');
    const b = join('half');
    await b.has('READY');
    a.ws.send("printf 'half:\\033['; until [ -e rest ]; do sleep 0.02; done; printf '6n.end'\n");
    await a.has('half:\x1b[');
    await b.has('half:');
    expect(b.text.endsWith('half:')).toBe(true);
    b.ws.send('\n');
    await until(() => b.text.endsWith('half:\x1b['));
    touch('rest');
    await Promise.all([a.has('.end'), b.has('.end')]);
    expect(b.text.endsWith('half:\x1b[6n.end')).toBe(true);
    await Promise.all([a.close(), b.close()]);
  });

  // More than a tab may be behind before it is closed, so the shell has to wait for it
  const MUCH = 24_000_000;

  test('the shell waits for its only tab, which then gets everything', async () => {
    const tab = await open(s, 'wait');
    const t0 = Date.now(); let at = 'start'; let other: Client | undefined;
    const say = setInterval(() => console.log(`PROGRESS ${name} ${((Date.now() - t0) / 1000).toFixed(1)} s, ${at}: first tab ${tab.text.length}, second ${other?.text.length}`), 3000);
    tab.acks = false;
    const from = tab.text.length;
    tab.ws.send(`yes 0123456789 | head -c ${MUCH}; : > written; echo DONE\n`);
    await until(() => tab.text.length > 2_000_000);
    // By the time another shell has written as much, one that did not wait would be done too
    at = 'second tab'; other = await open(s, 'meanwhile');
    other.ws.send(`yes 0123456789 | head -c ${MUCH}; echo DONE\n`);
    await other.has('DONE\n', 100000);
    await other.close();
    expect([tab.code, fs.existsSync(path.join(s.home, 'written'))]).toEqual([0, false]);
    at = 'rest of the first'; tab.acks = true;
    tab.ws.send(JSON.stringify({ type: 'ack', chars: tab.text.length }));
    await tab.has('DONE\n', 100000);
    expect(tab.text.length - from).toBe(MUCH + 'DONE\n'.length);
    clearInterval(say); console.log(`PROGRESS ${name} done in ${((Date.now() - t0) / 1000).toFixed(1)} s`);
    await tab.close();
  }, 120000);

  test('the shell goes on when the tab it waits for is closed', async () => {
    const tab = await open(s, 'leave');
    tab.acks = false;
    tab.ws.send(`yes 0123456789 | head -c ${MUCH}; : > left\n`);
    await until(() => tab.text.length > 2_000_000);
    expect(fs.existsSync(path.join(s.home, 'left'))).toBe(false);
    await tab.close();
    await until(() => fs.existsSync(path.join(s.home, 'left')), 20000);
    expect(fs.existsSync(path.join(s.home, 'left'))).toBe(true);
  });
});
