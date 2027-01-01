// Behaviour tests for the HTTP routes against the whole server built in-process by
// createServer, with real shells for the execute routes; the exact replies are pinned by the
// routes-*golden tests (ADR 062, ADR 064). The tests share one server and run in order.
import { afterAll, beforeAll, describe, expect, test } from 'bun:test';
import { createHash } from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { DEFAULT_THEME } from '../config';
import { startTestServer, type TestServer } from '../test-support/live-server';
import { NATIVE } from '../test-support/program';
import { type TmpHome, useTmpHome } from '../test-support/server-harness';
import { getVersion } from '../version';
import { resolveServerPaths } from './server-paths';

const __dirname = path.dirname(fileURLToPath(import.meta.url));

describe('server — routes', () => {
  let live: TestServer;
  let baseUrl: string;
  let home: TmpHome;

  beforeAll(async () => {
    home = useTmpHome('routes-test');
    live = await startTestServer({ paths: resolveServerPaths() });
    baseUrl = live.base;
  });

  afterAll(() => {
    live.close();
    home.restore();
  });

  test('GET /unknown returns 404', async () => {
    const res = await fetch(`${baseUrl}/unknown`);
    expect(res.status).toBe(404);
  });

  test('GET /ghostty-vt-small.wasm serves the official wasm byte for byte', async () => {
    const sidecar = JSON.parse(
      fs.readFileSync(
        path.resolve(__dirname, '../client/vendor/ghostty-vt/ghostty-vt-small.wasm.json'),
        'utf8',
      ),
    ) as { size: number; sha256: string };
    const res = await fetch(`${baseUrl}/ghostty-vt-small.wasm`);
    expect(res.status).toBe(200);
    expect(res.headers.get('content-type')).toBe('application/wasm');
    const body = new Uint8Array(await res.arrayBuffer());
    expect(body.byteLength).toBe(sidecar.size);
    expect(createHash('sha256').update(body).digest('hex')).toBe(sidecar.sha256);
  });

  test('only the wasm itself is served', async () => {
    // /ghostty-vt.wasm was the Coder engine's wasm, removed in ADR 047.
    for (const p of [
      '/ghostty-vt.wasm',
      '/ghostty-vt-small.wasm.json',
      '/ghostty-vt-small.wasm.minisig',
    ]) {
      const res = await fetch(`${baseUrl}${p}`);
      expect(res.status).toBe(404);
    }
  });

  // A page with ?vt=blood asks for these two (ADR 079); only a build has them.
  const built = NATIVE || fs.existsSync(path.resolve(__dirname, '../../dist/client.html'));
  test.skipIf(!built)('/dist/ serves the script and the wasm of Blood', async () => {
    const dir = path.resolve(__dirname, '../client/vendor/blood');
    const wasm = await fetch(`${baseUrl}/dist/blood-vt.wasm`);
    expect([wasm.status, wasm.headers.get('content-type')]).toEqual([200, 'application/wasm']);
    const body = Buffer.from(await wasm.arrayBuffer());
    expect(body.equals(fs.readFileSync(path.join(dir, 'blood-vt.wasm')))).toBe(true);
    const script = await fetch(`${baseUrl}/dist/client-blood.js`);
    expect([script.status, script.headers.get('content-type')]).toEqual([
      200,
      'application/javascript',
    ]);
    // The page's own script is what names them.
    const page = await (await fetch(`${baseUrl}/dist/client-browser.js`)).text();
    for (const name of ['client-blood.js', '/dist/blood-vt.wasm']) expect(page).toContain(name);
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

  test('GET /?vt=blood keeps the choice of the engine', async () => {
    const res = await fetch(`${baseUrl}/?vt=blood`, { redirect: 'manual' });
    expect([res.status, res.headers.get('location')]).toEqual([302, '/s/main?vt=blood']);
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
    expect(body.version).toBe(getVersion());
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
    // Pinned literal: the whitelist the route built by hand before CLIENT_CONFIG_KEYS existed.
    const expected = {
      cols: 80,
      rows: 24,
      fontSize: 13,
      fontFamily: "Menlo, Consolas, 'DejaVu Sans Mono', monospace, 'STIX Two Text'",
      cursorStyle: 'bar',
      cursorStyleBlink: true,
      scrollback: 256 * 1024,
      scrollbackLines: 10000,
      theme: DEFAULT_THEME,
      colorScheme: 'auto',
      copyOnSelect: true,
      rightClickBehavior: 'contextMenu',
      clipboardWrite: true,
      bellTitle: true,
      desktopNotifications: true,
      mouseScrollSpeed: 1,
      padding: 0,
      keyboardBindings: [],
      conpty: process.platform === 'win32',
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
    live.dropConnections();
    await live.stopped;
    expect(live.stops()).toBe(1);
    await expect(fetch(`${baseUrl}/api/sessions`)).rejects.toThrow();
  });
});
