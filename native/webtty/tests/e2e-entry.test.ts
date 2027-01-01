// End-to-end tests of what only the server's own process shows: the PORT variable, its removal
// from the shell's environment, the localhost bind and the exit on stop (ADR 062, ADR 064,
// ADR 080).
import { afterAll, beforeAll, describe, expect, test } from 'bun:test';
import { type Running, ready, startServer, until } from './servers';

describe.skipIf(!ready)('server entry', () => {
  let server: Running;
  let port: number;

  beforeAll(async () => {
    // The config asks for 'localhost', which the server binds as 127.0.0.1.
    const config = JSON.stringify({ host: 'localhost' });
    server = await startServer('native', config, { SHELL: '/bin/sh' });
    port = server.port;
  });

  afterAll(() => server?.stop());

  test('listens on the PORT variable, bound to 127.0.0.1 and shown as localhost', async () => {
    const res = await fetch(`http://127.0.0.1:${port}/api/server/status`);
    expect(res.status).toBe(200);
    expect(server.log()).toContain(`listening on http://localhost:${port}`);
  });

  test('PORT is removed from the environment commands inherit', async () => {
    const base = `http://127.0.0.1:${port}`;
    await fetch(`${base}/api/sessions`, { method: 'POST', body: '{"id":"port-leak"}' });
    // /execute needs a running shell; the PTY socket spawns it.
    const ws = new WebSocket(`ws://127.0.0.1:${port}/ws/port-leak/pty?cols=80&rows=24`);
    await new Promise((resolve, reject) => {
      ws.onopen = resolve;
      ws.onerror = reject;
    });
    const res = await fetch(`${base}/s/port-leak/execute`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        cmd: process.execPath,
        args: ['-e', 'console.log(process.env.PORT ?? "")'],
      }),
    });
    ws.close();
    const lines = (await res.text())
      .trim()
      .split('\n')
      .map((l) => JSON.parse(l) as Record<string, unknown>);
    const stdoutLine = lines.find((l) => l.stream === 'stdout');
    expect(String(stdoutLine?.data).trim()).toBe('');
    expect(lines.at(-1)).toEqual({ exit: 0 });
  });

  test('POST /api/server/stop ends the process with exit code 0', async () => {
    const res = await fetch(`http://127.0.0.1:${port}/api/server/stop`, { method: 'POST' });
    expect(await res.text()).toBe('stopping');
    await until(() => server.process.exitCode !== null);
    expect(server.process.exitCode).toBe(0);
  });
});
