// End-to-end tests of the HTTP routes against a whole server, with real shells for the execute
// routes (ADR 062, ADR 064, ADR 080). The exact replies are compared with webtty 2 in
// http.test.ts. The tests share one server and run in order.
import { afterAll, beforeAll, describe, expect, test } from 'bun:test';
import fs from 'node:fs';
import path from 'node:path';
import type { ClientConfig } from '../../../src/client/app/client-config';
import { type Running, ready, startServer, until, VERSION } from './servers';

describe.skipIf(!ready)('server — routes', () => {
  let server: Running;
  let baseUrl: string;

  beforeAll(async () => {
    server = await startServer('native', JSON.stringify({ shell: '/bin/sh' }));
    baseUrl = server.base;
  });

  afterAll(() => server?.stop());

  test('GET /unknown returns 404', async () => {
    const res = await fetch(`${baseUrl}/unknown`);
    expect(res.status).toBe(404);
  });

  // The page asks for it there (ADR 079).
  test('/dist/ serves the wasm the page names, byte for byte', async () => {
    const wasm = await fetch(`${baseUrl}/dist/blood-vt.wasm`);
    expect([wasm.status, wasm.headers.get('content-type')]).toEqual([200, 'application/wasm']);
    const body = Buffer.from(await wasm.arrayBuffer());
    const source = path.resolve(
      import.meta.dirname,
      '../../../src/client/vendor/blood-vt/blood-vt.wasm',
    );
    expect(body.equals(fs.readFileSync(source))).toBe(true);
    const page = await (await fetch(`${baseUrl}/dist/client-browser.js`)).text();
    expect(page).toContain('/dist/blood-vt.wasm');
  });

  test('GET / redirects to /s/main when no sessions exist', async () => {
    const res = await fetch(`${baseUrl}/`, { redirect: 'manual' });
    expect(res.status).toBe(302);
    expect(res.headers.get('location')).toBe('/s/main');
  });

  test('GET / creates main session when no sessions exist', async () => {
    const res = await fetch(`${baseUrl}/api/sessions/main`);
    expect(res.status).toBe(200);
    const body = (await res.json()) as { id: string };
    expect(body.id).toBe('main');
  });

  test('GET / keeps the query', async () => {
    const res = await fetch(`${baseUrl}/?a=b`, { redirect: 'manual' });
    expect([res.status, res.headers.get('location')]).toEqual([302, '/s/main?a=b']);
  });

  test('GET /s/:id returns static HTML shell', async () => {
    const res = await fetch(`${baseUrl}/s/main`);
    expect(res.status).toBe(200);
    expect(res.headers.get('content-type')).toContain('text/html');
    const body = await res.text();
    expect(body).toContain('<!doctype html>');
    expect(body).toContain('client-browser.js');
  });

  test('GET /s/:id returns 404 for unknown session', async () => {
    const res = await fetch(`${baseUrl}/s/does-not-exist`);
    expect(res.status).toBe(404);
  });

  test('GET /api/server/status returns the package version', async () => {
    const res = await fetch(`${baseUrl}/api/server/status`);
    expect(res.status).toBe(200);
    const body = (await res.json()) as { version: string };
    expect(body.version).toBe(VERSION.native);
  });

  test('GET /api/config returns client config keys', async () => {
    const res = await fetch(`${baseUrl}/api/config`);
    expect(res.status).toBe(200);
    const body = (await res.json()) as Record<string, unknown>;
    expect(typeof body.cols).toBe('number');
    expect(typeof body.rows).toBe('number');
    expect(typeof body.fontSize).toBe('number');
    expect(typeof body.copyOnSelect).toBe('boolean');
    expect(typeof body.rightClickBehavior).toBe('string');
    expect(body.clipboardWrite).toBe(true);
    expect(body.bellTitle).toBe(true);
    expect(body.desktopNotifications).toBe(true);
    expect(typeof body.mouseScrollSpeed).toBe('number');
    expect(body.scrollbackLines).toBe(10000);
    expect(typeof body.padding).toBe('number');
    expect(body.port).toBeUndefined();
    expect(body.host).toBeUndefined();
    expect(body.shell).toBeUndefined();
    expect(body.logs).toBeUndefined();
  });

  test('GET /api/config sends exactly the client keys, in order, with the default values', async () => {
    // The type is what the page reads, so a key it does not know or misses does not compile.
    const expected: ClientConfig = {
      cols: 80,
      rows: 24,
      fontSize: 13,
      fontFamily: "Menlo, Consolas, 'DejaVu Sans Mono', monospace, 'STIX Two Text'",
      cursorStyle: 'bar',
      cursorStyleBlink: true,
      scrollback: 256 * 1024,
      scrollbackLines: 10000,
      theme: {
        background: '#000000',
        foreground: '#CCCCCC',
        cursor: '#FFFFFF',
        selection: '#FFFFFF',
        black: '#0C0C0C',
        red: '#C50F1F',
        green: '#13A10E',
        yellow: '#C19C00',
        blue: '#0037DA',
        purple: '#881798',
        cyan: '#3A96DD',
        white: '#CCCCCC',
        brightBlack: '#767676',
        brightRed: '#E74856',
        brightGreen: '#16C60C',
        brightYellow: '#F9F1A5',
        brightBlue: '#3B78FF',
        brightPurple: '#B4009E',
        brightCyan: '#61D6D6',
        brightWhite: '#F2F2F2',
      },
      colorScheme: 'auto',
      copyOnSelect: true,
      rightClickBehavior: 'contextMenu',
      clipboardWrite: true,
      bellTitle: true,
      desktopNotifications: true,
      mouseScrollSpeed: 1,
      padding: 0,
      keyboardBindings: [],
      conpty: false,
    };
    const res = await fetch(`${baseUrl}/api/config`);
    expect(res.headers.get('content-type')).toBe('application/json');
    expect(await res.text()).toBe(JSON.stringify(expected));
  });

  test('GET /api/sessions returns array', async () => {
    const res = await fetch(`${baseUrl}/api/sessions`);
    expect(res.status).toBe(200);
    const body = await res.json();
    expect(Array.isArray(body)).toBe(true);
  });

  test('GET /api/sessions includes pid field (null before PTY spawns)', async () => {
    const res = await fetch(`${baseUrl}/api/sessions`);
    const body = (await res.json()) as Array<{ id: string; pid: number | null }>;
    expect(body.length).toBeGreaterThan(0);
    for (const s of body) {
      expect('pid' in s).toBe(true);
    }
  });

  test('POST /api/sessions creates session with given id', async () => {
    const res = await fetch(`${baseUrl}/api/sessions`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ id: 'test-session' }),
    });
    expect(res.status).toBe(201);
    const body = (await res.json()) as { id: string; connected: boolean };
    expect(body.id).toBe('test-session');
    expect(body.connected).toBe(false);
  });

  test('POST /api/sessions auto-generates id when omitted', async () => {
    const res = await fetch(`${baseUrl}/api/sessions`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: '{}',
    });
    expect(res.status).toBe(201);
    const body = (await res.json()) as { id: string };
    expect(body.id).toMatch(/^[a-f0-9]{8}$/);
    const other = await fetch(`${baseUrl}/api/sessions`, { method: 'POST', body: '{}' });
    expect(((await other.json()) as { id: string }).id).not.toBe(body.id);
  });

  test('POST /api/sessions returns 409 for duplicate id', async () => {
    const res = await fetch(`${baseUrl}/api/sessions`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ id: 'test-session' }),
    });
    expect(res.status).toBe(409);
  });

  test('POST /api/sessions returns 400 for invalid id', async () => {
    const res = await fetch(`${baseUrl}/api/sessions`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ id: 'INVALID ID!' }),
    });
    expect(res.status).toBe(400);
  });

  test('POST /api/sessions returns 400 for non-existent baseDir', async () => {
    const res = await fetch(`${baseUrl}/api/sessions`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ id: 'basedir-missing', baseDir: '/no/such/path' }),
    });
    expect(res.status).toBe(400);
    const body = (await res.json()) as { error: string };
    expect(body.error).toContain('does not exist');
  });

  test('POST /api/sessions returns 400 when baseDir is a file not a directory', async () => {
    const res = await fetch(`${baseUrl}/api/sessions`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ id: 'basedir-file', baseDir: import.meta.path }),
    });
    expect(res.status).toBe(400);
    const body = (await res.json()) as { error: string };
    expect(body.error).toContain('not a directory');
  });

  test('GET /api/sessions/:id returns session', async () => {
    const res = await fetch(`${baseUrl}/api/sessions/test-session`);
    expect(res.status).toBe(200);
    const body = (await res.json()) as { id: string };
    expect(body.id).toBe('test-session');
  });

  test('GET /api/sessions/:id returns 404 for unknown id', async () => {
    const res = await fetch(`${baseUrl}/api/sessions/does-not-exist`);
    expect(res.status).toBe(404);
  });

  test('PATCH /api/sessions/:id renames session', async () => {
    const res = await fetch(`${baseUrl}/api/sessions/test-session`, {
      method: 'PATCH',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ id: 'renamed-session' }),
    });
    expect(res.status).toBe(200);
    const body = (await res.json()) as { id: string };
    expect(body.id).toBe('renamed-session');

    expect((await fetch(`${baseUrl}/api/sessions/test-session`)).status).toBe(404);
    expect((await fetch(`${baseUrl}/api/sessions/renamed-session`)).status).toBe(200);
  });

  test('PATCH /api/sessions/:id returns 409 for conflicting id', async () => {
    const res = await fetch(`${baseUrl}/api/sessions/renamed-session`, {
      method: 'PATCH',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ id: 'main' }),
    });
    expect(res.status).toBe(409);
  });

  test('DELETE /api/sessions/:id removes session', async () => {
    const res = await fetch(`${baseUrl}/api/sessions/renamed-session`, { method: 'DELETE' });
    expect(res.status).toBe(204);
    expect((await fetch(`${baseUrl}/api/sessions/renamed-session`)).status).toBe(404);
  });

  test('DELETE /api/sessions/:id returns 404 for unknown id', async () => {
    const res = await fetch(`${baseUrl}/api/sessions/does-not-exist`, { method: 'DELETE' });
    expect(res.status).toBe(404);
  });

  test('GET /p/:pid returns 404 for unknown pid', async () => {
    const res = await fetch(`${baseUrl}/p/99999999`, { redirect: 'manual' });
    expect(res.status).toBe(404);
  });

  test('GET /p/:pid returns 404 for non-numeric pid', async () => {
    const res = await fetch(`${baseUrl}/p/notanumber`, { redirect: 'manual' });
    expect(res.status).toBe(404);
  });

  test('POST /s/:id/publish returns 404 for unknown session', async () => {
    const res = await fetch(`${baseUrl}/s/no-such-session/publish`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ type: 'test' }),
    });
    expect(res.status).toBe(404);
  });

  test('POST /s/:id/publish returns 400 for wrong content-type', async () => {
    await fetch(`${baseUrl}/api/sessions`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ id: 'publish-ct-test' }),
    });
    const res = await fetch(`${baseUrl}/s/publish-ct-test/publish`, {
      method: 'POST',
      headers: { 'Content-Type': 'text/plain' },
      body: 'hello',
    });
    expect(res.status).toBe(400);
  });

  test('POST /s/:id/publish returns 409 when PTY not running', async () => {
    await fetch(`${baseUrl}/api/sessions`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ id: 'publish-no-pty' }),
    });
    const res = await fetch(`${baseUrl}/s/publish-no-pty/publish`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ type: 'test' }),
    });
    expect(res.status).toBe(409);
  });

  test('POST /s/:id/execute returns 404 for unknown session', async () => {
    const res = await fetch(`${baseUrl}/s/no-such-session/execute`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ cmd: 'echo', args: [] }),
    });
    expect(res.status).toBe(404);
  });

  test('POST /s/:id/execute returns 400 for wrong content-type', async () => {
    await fetch(`${baseUrl}/api/sessions`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ id: 'execute-ct-test' }),
    });
    const res = await fetch(`${baseUrl}/s/execute-ct-test/execute`, {
      method: 'POST',
      headers: { 'Content-Type': 'text/plain' },
      body: 'hello',
    });
    expect(res.status).toBe(400);
  });

  test('POST /s/:id/execute returns 409 when PTY not running', async () => {
    await fetch(`${baseUrl}/api/sessions`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ id: 'execute-no-pty' }),
    });
    const res = await fetch(`${baseUrl}/s/execute-no-pty/execute`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ cmd: 'echo', args: [] }),
    });
    expect(res.status).toBe(409);
  });

  test('POST /s/:id/execute returns 400 for invalid body', async () => {
    await fetch(`${baseUrl}/api/sessions`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ id: 'execute-bad-body' }),
    });
    const wsUrl = baseUrl.replace(/^http/, 'ws');
    const ws = new WebSocket(`${wsUrl}/ws/execute-bad-body/pty?cols=80&rows=24`);
    await new Promise<void>((resolve, reject) => {
      ws.onopen = () => resolve();
      ws.onerror = () => reject(new Error('WS error'));
      setTimeout(() => reject(new Error('WS timeout')), 5000);
    });
    const res = await fetch(`${baseUrl}/s/execute-bad-body/execute`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ cmd: 123, args: [] }),
    });
    ws.close();
    expect(res.status).toBe(400);
  });

  test('POST /s/:id/execute streams ndjson stdout and exit line', async () => {
    await fetch(`${baseUrl}/api/sessions`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ id: 'execute-happy' }),
    });
    const wsUrl = baseUrl.replace(/^http/, 'ws');
    const ws = new WebSocket(`${wsUrl}/ws/execute-happy/pty?cols=80&rows=24`);
    await new Promise<void>((resolve, reject) => {
      ws.onopen = () => resolve();
      ws.onerror = () => reject(new Error('WS error'));
      setTimeout(() => reject(new Error('WS timeout')), 5000);
    });
    const res = await fetch(`${baseUrl}/s/execute-happy/execute`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ cmd: 'echo', args: ['hello-execute'] }),
    });
    ws.close();
    expect(res.status).toBe(200);
    expect(res.headers.get('content-type')).toContain('application/x-ndjson');
    const text = await res.text();
    const lines = text
      .trim()
      .split('\n')
      .filter(Boolean)
      .map((l) => JSON.parse(l) as Record<string, unknown>);
    const stdoutLine = lines.find((l) => l.stream === 'stdout');
    expect(stdoutLine).toBeDefined();
    expect(String(stdoutLine?.data)).toContain('hello-execute');
    const exitLine = lines.find((l) => 'exit' in l);
    expect(exitLine).toBeDefined();
    expect(exitLine?.exit).toBe(0);
  });

  test('POST /s/:id/execute streams stderr and exit:1 for unknown command', async () => {
    await fetch(`${baseUrl}/api/sessions`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ id: 'execute-enoent' }),
    });
    const wsUrl = baseUrl.replace(/^http/, 'ws');
    const ws = new WebSocket(`${wsUrl}/ws/execute-enoent/pty?cols=80&rows=24`);
    await new Promise<void>((resolve, reject) => {
      ws.onopen = () => resolve();
      ws.onerror = () => reject(new Error('WS error'));
      setTimeout(() => reject(new Error('WS timeout')), 5000);
    });
    const res = await fetch(`${baseUrl}/s/execute-enoent/execute`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ cmd: '__no_such_command__', args: [] }),
    });
    ws.close();
    expect(res.status).toBe(200);
    const text = await res.text();
    const lines = text
      .trim()
      .split('\n')
      .filter(Boolean)
      .map((l) => JSON.parse(l) as Record<string, unknown>);
    const stderrLine = lines.find((l) => l.stream === 'stderr');
    expect(stderrLine).toBeDefined();
    const exitLine = lines.find((l) => 'exit' in l);
    expect(exitLine).toBeDefined();
    expect(exitLine?.exit).toBe(1);
    expect(exitLine?.code).toBe('ENOENT');
    expect(typeof exitLine?.error).toBe('string');
  });

  test('POST /api/server/stop returns 200 and stops server', async () => {
    const res = await fetch(`${baseUrl}/api/server/stop`, { method: 'POST' });
    expect(res.status).toBe(200);
    expect(await res.text()).toBe('stopping');
    await until(() => server.process.exitCode !== null);
    expect(server.process.exitCode).toBe(0);
    await expect(fetch(`${baseUrl}/api/sessions`)).rejects.toThrow();
  });
});
