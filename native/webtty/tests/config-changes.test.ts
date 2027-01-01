// The config file is read anew for each shell and each command, so a change needs no restart,
// and a mistake in it stops neither the server nor the shells that run. On webtty 2 as well.
import { describe, expect, setDefaultTimeout, test } from 'bun:test';
import fs from 'node:fs';
import path from 'node:path';
import { type Running, ready, startServer } from './servers';
import { Client, create, open, SHELL } from './terminals';

setDefaultTimeout(30000);

describe.skipIf(!ready).each(['node', 'native'] as const)(
  'the config of a running server (%s)',
  (name) => {
    const write = (s: Running, config: string) =>
      fs.writeFileSync(path.join(s.home, '.config/webtty/config.json'), config);
    const execute = async (s: Running, id: string) => {
      const res = await fetch(`${s.base}/s/${id}/execute`, {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ cmd: 'sh', args: ['-c', 'echo "$MARK"'] }),
      });
      return [res.status, await res.text()];
    };
    const printed = (data: string) => [
      200,
      `{"stream":"stdout","data":"${data}\\n"}\n{"exit":0}\n`,
    ];

    test('a change counts for the next shell and command, a mistake only for those', async () => {
      const s = await startServer(name, '{}');
      const shell = path.join(s.home, 'shell');
      fs.writeFileSync(shell, SHELL, { mode: 0o755 });
      const config = (MARK: string) => JSON.stringify({ shell, env: { MARK } });
      const ask = async (tab: Client) => {
        const from = tab.text.length;
        tab.ws.send('echo "<$MARK>"\n');
        await tab.has('>\n');
        return tab.text.slice(from);
      };

      write(s, config('one'));
      const first = await open(s, 'first');
      write(s, config('two'));
      const second = await open(s, 'second');
      expect([await ask(first), await ask(second)]).toEqual(['<one>\n', '<two>\n']);
      expect(await execute(s, 'first')).toEqual(printed('two'));

      write(s, '{"shell":');
      await create(s, 'third');
      const [status, text] = await execute(s, 'first');
      expect([status, text]).toEqual([500, expect.stringContaining('invalid JSON in config file')]);
      if (name === 'native') {
        // webtty 2 ends with an error here
        const third = new Client(s, '/ws/third/pty?flow=1');
        expect(await third.closed()).toEqual([1011, 'no shell']);
        expect(third.text).toContain('invalid JSON in config file');
      }
      first.ws.send('echo still here\n');
      await first.has('still here');

      write(s, config('three'));
      const third = await open(s, 'third');
      expect(await ask(third)).toBe('<three>\n');
      await s.stop();
    });
  },
);
