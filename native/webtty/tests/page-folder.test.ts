// The native program serves the page from the folder that WEBTTY_DIST names, for work on the page
// without a new build of the program (ADR 080).
import { afterAll, beforeAll, describe, expect, test } from 'bun:test';
import fs from 'node:fs';
import path from 'node:path';
import { type Running, ready, startServer, tempHome } from './servers';

describe.skipIf(!ready)('WEBTTY_DIST', () => {
  let server: Running;
  const folder = tempHome();
  const write = (name: string, text: string) => fs.writeFileSync(path.join(folder, name), text);

  beforeAll(async () => {
    write('client.html', 'the page');
    write('client.css', 'the first style');
    write('other.txt', 'not of the page');
    server = await startServer('native', '{}', { WEBTTY_DIST: folder });
  });
  afterAll(async () => {
    await server?.stop();
    fs.rmSync(folder, { recursive: true, force: true });
  });

  const get = async (target: string) => {
    const reply = await fetch(`${server.base}${target}`);
    return [reply.status, reply.headers.get('content-type'), await reply.text()];
  };

  test('the page and its files come from the folder, as they are now', async () => {
    expect(await get('/')).toEqual([200, 'text/html', 'the page']);
    expect(await get('/dist/client.css')).toEqual([200, 'text/css', 'the first style']);
    write('client.css', 'the second style');
    expect(await get('/dist/client.css')).toEqual([200, 'text/css', 'the second style']);
  });

  test('a file that is missing there, or is none of the page, is not found', async () => {
    for (const target of ['/dist/client-browser.js', '/dist/other.txt', '/dist/../other.txt']) {
      expect([target, (await get(target))[0]]).toEqual([target, 404]);
    }
  });
});
