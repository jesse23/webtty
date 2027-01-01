// A place of its own to install webtty in and use it from: home, caches, temporary folder, port
// (service, ADR 082). Every path has a space in it.

import fs from 'node:fs';
import net from 'node:net';
import path from 'node:path';

export interface Done {
  code: number;
  out: string;
  err: string;
}

function freePort(): Promise<number> {
  return new Promise((resolve) => {
    const server = net.createServer().listen(0, '127.0.0.1', () => {
      const { port } = server.address() as net.AddressInfo;
      server.close(() => resolve(port));
    });
  });
}

/** Throws with both values unless they are the same. */
export function same(what: string, found: unknown, wanted: unknown): void {
  const [a, b] = [found, wanted].map((value) => JSON.stringify(value));
  if (a !== b) throw new Error(`${what}: ${a}, and not ${b}`);
}

export class Sandbox {
  readonly log: string[] = [];

  private constructor(
    readonly root: string,
    private readonly env: Record<string, string>,
    private readonly config: string,
    private readonly port: number,
  ) {}

  static async make(parent: string, name: string, registry: string): Promise<Sandbox> {
    const root = path.join(parent, name.replaceAll(/[^\w-]+/g, ' '));
    const home = path.join(root, 'home');
    for (const folder of ['home/.config/webtty', 'tmp', 'project', 'npm/lib'])
      fs.mkdirSync(path.join(root, folder), { recursive: true });
    const port = await freePort();
    const config = `${JSON.stringify({ port, shell: '/bin/sh', fontSize: 17 })}\n`;
    fs.writeFileSync(path.join(home, '.config/webtty/config.json'), config);
    // Not what an npm or Bun above this one has set for its own children
    const outer = Object.entries(process.env).filter(
      ([key, value]) => value !== undefined && !/^(npm|bun|webtty|(port|path)$)/i.test(key),
    ) as [string, string][];
    // Without the folders of the repository's own programs, such as webtty 2, which bunx would run
    const folders = (process.env.PATH ?? '').split(path.delimiter);
    const PATH = folders
      .filter((folder) => !/node_modules[\\/]\.bin/.test(folder))
      .join(path.delimiter);
    return new Sandbox(
      root,
      {
        ...Object.fromEntries(outer),
        PATH,
        HOME: home,
        USERPROFILE: home,
        TMPDIR: path.join(root, 'tmp'),
        TEMP: path.join(root, 'tmp'),
        TMP: path.join(root, 'tmp'),
        SHELL: '/bin/sh',
        WEBTTY_NO_OPEN: '1',
        npm_config_registry: registry,
        npm_config_cache: path.join(root, 'npm-cache'),
        npm_config_prefix: path.join(root, 'npm'),
        npm_config_audit: 'false',
        npm_config_fund: 'false',
        npm_config_update_notifier: 'false',
        BUN_INSTALL: path.join(root, 'bun'),
        BUN_INSTALL_CACHE_DIR: path.join(root, 'bun-cache'),
      },
      config,
      port,
    );
  }

  /** Runs a command in the project folder. */
  async run(argv: string[], input?: string): Promise<Done> {
    const started = performance.now();
    // npm and npx are scripts there
    const command = process.platform === 'win32' ? ['cmd', '/c', ...argv] : argv;
    const child = Bun.spawn(command, {
      cwd: path.join(this.root, 'project'),
      env: this.env,
      stdin: input === undefined ? 'ignore' : new Blob([input]),
      stdout: 'pipe',
      stderr: 'pipe',
      // A wait without an end would hide the log
      timeout: 120_000,
    });
    const [out, err, code] = await Promise.all([
      new Response(child.stdout).text(),
      new Response(child.stderr).text(),
      child.exited,
    ]);
    const ms = Math.round(performance.now() - started);
    this.log.push(`$ ${argv.join(' ')}  [${code}, ${ms} ms]\n${out}${err}`.trimEnd());
    return { code, out, err };
  }

  /** The same, and throws unless it ends with 0. */
  async ok(argv: string[], input?: string): Promise<Done> {
    const done = await this.run(argv, input);
    if (done.code !== 0) throw new Error(`${argv.join(' ')} ended with ${done.code}\n${done.err}`);
    return done;
  }

  /** What `npm install -g` and `bun add -g` put into the PATH. */
  bin(tool: 'npm' | 'bun'): string[] {
    const folder = process.platform === 'win32' && tool === 'npm' ? 'npm' : `${tool}/bin`;
    const file = process.platform === 'win32' ? (tool === 'npm' ? '.cmd' : '.exe') : '';
    return [path.join(this.root, folder, `webtty${file}`)];
  }

  /** Throws if the config is not as it was written at first. */
  configUnchanged(): void {
    const file = path.join(this.root, 'home/.config/webtty/config.json');
    same('the config', fs.readFileSync(file, 'utf8'), this.config);
  }

  /** A server, a session, a command in it with its exit code and stdout, and the end. */
  async use(webtty: string[], version: string): Promise<void> {
    same('--version', (await this.ok([...webtty, '--version'])).out.trim(), version);
    same('start', (await this.ok([...webtty, 'start'])).out.trim(), 'webtty started');
    await this.ok([...webtty, 'run', 'a-session']);
    const argv = ['run', 'a-session', 'sh', '-c', 'echo "$1"; exit 7', 'sh', 'two  words'];
    const { code, out } = await this.run([...webtty, ...argv]);
    same('a command in the session', [code, out], [7, 'two  words\n']);
    same('ls', (await this.ok([...webtty, 'ls'])).out.includes('a-session'), true);
    await this.stop(webtty);
  }

  /** Ends the server that a failed test left. */
  async cleanUp(): Promise<void> {
    await fetch(`http://127.0.0.1:${this.port}/api/server/stop`, { method: 'POST' }).catch(
      () => {},
    );
  }

  async stop(webtty: string[]): Promise<void> {
    same('stop', (await this.ok([...webtty, 'stop'])).out.trim(), 'webtty stopped');
  }
}
