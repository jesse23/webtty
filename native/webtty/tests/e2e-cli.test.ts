// End-to-end tests of the CLI: each runs it as a subprocess against a real server on a free port,
// with a temporary HOME (ADR 063, ADR 064, ADR 080).
import { afterAll, beforeAll, describe, expect, test } from 'bun:test';
import fs from 'node:fs';
import path from 'node:path';
import { freePort, NATIVE, type Running, ready, startServer, tempHome, until } from './servers';

const tmpHome = tempHome();

afterAll(() => fs.rmSync(tmpHome, { recursive: true, force: true }));

/** Whether a server answers there. */
const answers = (baseUrl: string) =>
  fetch(`${baseUrl}/api/sessions`).then(
    (res) => res.ok,
    () => false,
  );

async function runCli(
  port: number,
  ...args: string[]
): Promise<{ stdout: string; stderr: string; exitCode: number }> {
  // Write config with the test port where the CLI reads it.
  const cfgDir = path.join(tmpHome, '.config', 'webtty');
  fs.mkdirSync(cfgDir, { recursive: true });
  fs.writeFileSync(path.join(cfgDir, 'config.json'), JSON.stringify({ port }));

  const proc = Bun.spawn([NATIVE, ...args], {
    env: { ...process.env, WEBTTY_NO_OPEN: '1', HOME: tmpHome },
    stdout: 'pipe',
    stderr: 'pipe',
  });
  const [stdout, stderr] = await Promise.all([
    new Response(proc.stdout).text(),
    new Response(proc.stderr).text(),
  ]);
  const exitCode = await proc.exited;
  return { stdout: stdout.trim(), stderr: stderr.trim(), exitCode };
}

describe.skipIf(!ready)('cli — lifecycle', () => {
  let port: number;
  let baseUrl: string;

  beforeAll(async () => {
    port = await freePort();
    baseUrl = `http://127.0.0.1:${port}`;
  });

  afterAll(async () => {
    await fetch(`${baseUrl}/api/server/stop`, { method: 'POST' }).catch(() => {});
  });

  test('unknown command exits with error', async () => {
    const { stderr, exitCode } = await runCli(port, 'unknown');
    expect(exitCode).toBe(1);
    expect(stderr).toContain('unknown command');
  });

  test('start launches the server', async () => {
    const { stdout, exitCode } = await runCli(port, 'start');
    expect(exitCode).toBe(0);
    expect(stdout).toBe('webtty started');
    expect(await answers(baseUrl)).toBe(true);
  });

  test('start when already running reports already running', async () => {
    const { stdout, exitCode } = await runCli(port, 'start');
    expect(exitCode).toBe(0);
    expect(stdout).toBe('webtty is already running');
  });

  test('stop shuts down the server', async () => {
    const { stdout, exitCode } = await runCli(port, 'stop');
    expect(exitCode).toBe(0);
    expect(stdout).toBe('webtty stopped');
    await until(async () => !(await answers(baseUrl)), 3000);
    await expect(fetch(`${baseUrl}/api/sessions`)).rejects.toThrow();
  });

  test('stop when not running reports not running', async () => {
    const { stdout, exitCode } = await runCli(port, 'stop');
    expect(exitCode).toBe(0);
    expect(stdout).toBe('webtty is not running');
  });

  test('start launches server after stop', async () => {
    const { stdout, exitCode } = await runCli(port, 'start');
    expect(exitCode).toBe(0);
    expect(stdout).toBe('webtty started');
    expect(await answers(baseUrl)).toBe(true);
  });
});

describe.skipIf(!ready)('cli — session management', () => {
  let port: number;
  let baseUrl: string;
  let server: Running;

  beforeAll(async () => {
    server = await startServer('native');
    port = server.port;
    baseUrl = server.base;
  });

  afterAll(() => server?.stop());

  test('ls prints no sessions on empty server', async () => {
    const { stdout, exitCode } = await runCli(port, 'ls');
    expect(exitCode).toBe(0);
    expect(stdout).toContain('no sessions');
  });

  test('go creates a session and prints url', async () => {
    const { stdout, exitCode } = await runCli(port, 'go', 'my-session');
    expect(exitCode).toBe(0);
    expect(stdout).toContain(`/s/my-session`);

    const res = await fetch(`${baseUrl}/api/sessions/my-session`);
    expect(res.status).toBe(200);
  });

  test('go with existing id reuses session without error', async () => {
    const { stdout, exitCode } = await runCli(port, 'go', 'my-session');
    expect(exitCode).toBe(0);
    expect(stdout).toContain(`/s/my-session`);
  });

  test('go without id opens main session', async () => {
    const { stdout, exitCode } = await runCli(port, 'go');
    expect(exitCode).toBe(0);
    expect(stdout).toContain('/s/main');
  });

  test('ls shows created sessions', async () => {
    const { stdout, exitCode } = await runCli(port, 'ls');
    expect(exitCode).toBe(0);
    expect(stdout).toContain('my-session');
  });

  test('rename renames a session', async () => {
    const { stdout, exitCode } = await runCli(port, 'mv', 'my-session', 'renamed-session');
    expect(exitCode).toBe(0);
    expect(stdout).toContain('renamed');
    expect(stdout).toContain('renamed-session');

    expect((await fetch(`${baseUrl}/api/sessions/my-session`)).status).toBe(404);
    expect((await fetch(`${baseUrl}/api/sessions/renamed-session`)).status).toBe(200);
  });

  test('rename non-existent session exits with error', async () => {
    const { exitCode, stderr } = await runCli(port, 'mv', 'does-not-exist', 'new-name');
    expect(exitCode).toBe(1);
    expect(stderr).toContain('not found');
  });

  test('rm removes a session', async () => {
    const { stdout, exitCode } = await runCli(port, 'rm', 'renamed-session');
    expect(exitCode).toBe(0);
    expect(stdout).toContain('removed renamed-session');
    expect((await fetch(`${baseUrl}/api/sessions/renamed-session`)).status).toBe(404);
  });

  test('rm non-existent session exits with error', async () => {
    const { exitCode, stderr } = await runCli(port, 'rm', 'does-not-exist');
    expect(exitCode).toBe(1);
    expect(stderr).toContain('not found');
  });

  test('ls when server not running exits with error', async () => {
    const { stdout, exitCode } = await runCli(port + 1, 'ls');
    expect(exitCode).toBe(1);
    expect(stdout).toContain('not running');
  });
});

describe.skipIf(!ready)('cli — no-arg, help, config', () => {
  let port: number;
  let server: Running;

  beforeAll(async () => {
    server = await startServer('native');
    port = server.port;
  });

  afterAll(() => server?.stop());

  test('no-arg creates main session and prints url', async () => {
    const { stdout, exitCode } = await runCli(port);
    expect(exitCode).toBe(0);
    expect(stdout).toContain('/s/main');
  });

  test('no-arg reuses main session without error', async () => {
    const { stdout, exitCode } = await runCli(port);
    expect(exitCode).toBe(0);
    expect(stdout).toContain('/s/main');
  });

  test('key exits with error when not a TTY', async () => {
    const { stderr, exitCode } = await runCli(port, 'key');
    expect(exitCode).toBe(1);
    expect(stderr).toContain('requires an interactive terminal');
  });

  test('help prints usage', async () => {
    const { stdout, exitCode } = await runCli(port, 'help');
    expect(exitCode).toBe(0);
    expect(stdout).toContain('USAGE');
    expect(stdout).toContain('webtty');
  });

  test('config opens config path in $VISUAL', async () => {
    const expectedPath = path.join(tmpHome, '.config', 'webtty', 'config.json');
    const env: Record<string, string> = {
      ...process.env,
      PORT: String(port),
      HOME: tmpHome,
      VISUAL: 'echo',
    };
    delete env.EDITOR;
    const proc = Bun.spawn([NATIVE, 'config'], {
      env,
      stdout: 'pipe',
      stderr: 'pipe',
    });
    const [stdout] = await Promise.all([
      new Response(proc.stdout).text(),
      new Response(proc.stderr).text(),
    ]);
    const exitCode = await proc.exited;
    expect(exitCode).toBe(0);
    expect(stdout.trim()).toContain(expectedPath);
  });
});
