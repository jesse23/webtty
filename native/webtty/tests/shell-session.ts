// A real zsh or bash in a terminal of Bun's, started as a session starts it, in a temporary HOME
// with the startup files a test gives it (test support, ADR 074). No server is between the two,
// so the text is the shell's alone; sockets.test.ts checks that the server starts them this way.
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

/** The integration scripts in the source tree. */
export const SCRIPTS_DIR = path.resolve(import.meta.dir, '../shell-integration');

/** How long to wait for a shell before the test fails; far above what any step takes. */
const DEADLINE_MS = 15_000;

/** What a {@link ShellSession} runs. */
export interface ShellSessionOptions {
  /** Path of the shell. */
  shell: string;
  /** Files to write into the HOME first, by relative path. */
  files?: Record<string, string>;
  /** The `shellIntegration` setting. */
  mode?: 'detect' | 'none';
  /** The config's `env`. */
  env?: Record<string, string>;
  /** The integration scripts; {@link SCRIPTS_DIR} when omitted. */
  dir?: string;
}

/** Makes a temporary HOME holding `files`; its path has no symlink in it. */
export function makeHome(files: Record<string, string> = {}): string {
  const home = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'webtty shell ')));
  for (const [name, text] of Object.entries(files)) {
    const file = path.join(home, name);
    fs.mkdirSync(path.dirname(file), { recursive: true });
    fs.writeFileSync(file, text);
  }
  return home;
}

/**
 * Output as a reader sees it, with the marks as `<A>`, `<B>`, `<C>` and `<D;status>`: escape
 * sequences, carriage returns and the characters zsh's line editor types over are removed.
 */
export function readable(output: string): string {
  return (
    output
      // biome-ignore lint/suspicious/noControlCharactersInRegex: matching terminal sequences
      .replace(/\x1b\]133;([^\x07]*)\x07/g, '<$1>')
      // biome-ignore lint/suspicious/noControlCharactersInRegex: matching terminal sequences
      .replace(/\x1b\[[0-9;?]*[ -/]*[@-~]/g, '')
      // biome-ignore lint/suspicious/noControlCharactersInRegex: keypad mode, from Debian's zshrc
      .replace(/\x1b[=>]/g, '')
      // biome-ignore lint/suspicious/noControlCharactersInRegex: a character and its backspace
      .replace(/.\x08/g, '')
      .replace(/\r/g, '')
  );
}

/** The command and the environment that load the scripts in `dir` into `shell`. */
function marked(shell: string, env: Record<string, string>, dir: string) {
  if (path.basename(shell) === 'bash') {
    return { cmd: [shell, '--rcfile', path.join(dir, 'bash/webtty.bash')], env };
  }
  const own = env.ZDOTDIR === undefined ? {} : { WEBTTY_ZDOTDIR: env.ZDOTDIR };
  return { cmd: [shell], env: { ...env, ...own, ZDOTDIR: path.join(dir, 'zsh') } };
}

/** The live shell. Each step waits for the shell's own output or files, never for a time. */
export class ShellSession {
  private output = '';
  private readonly shell: Bun.Subprocess;
  private exited = false;

  constructor(
    readonly home: string,
    options: ShellSessionOptions,
  ) {
    const env: Record<string, string> = {
      ...(process.env as Record<string, string>),
      TERM: 'xterm-256color',
      COLORTERM: 'truecolor',
      HOME: home,
      ...options.env,
    };
    const start =
      options.mode === 'none'
        ? { cmd: [options.shell], env }
        : marked(options.shell, env, options.dir ?? SCRIPTS_DIR);
    const decoder = new TextDecoder();
    this.shell = Bun.spawn(start.cmd, {
      cwd: home,
      env: start.env,
      terminal: {
        cols: 200,
        rows: 50,
        data: (_terminal, bytes) => {
          this.output += decoder.decode(bytes, { stream: true });
        },
      },
      onExit: () => {
        this.exited = true;
      },
    });
  }

  /** Everything printed so far, {@link readable}. */
  get text(): string {
    return readable(this.output);
  }

  /** Types `line` and Enter. */
  enter(line: string): void {
    this.shell.terminal?.write(`${line}\n`);
  }

  /** Resolves once `done` holds; rejects with the output if the shell exits or hangs first. */
  async until(done: () => boolean): Promise<void> {
    const deadline = Date.now() + DEADLINE_MS;
    while (!done()) {
      if (this.exited) throw new Error(`the shell exited:\n${this.text}`);
      if (Date.now() > deadline) throw new Error(`timed out:\n${this.text}`);
      await new Promise((resolve) => setTimeout(resolve, 10));
    }
  }

  /** Waits for `prompt` to be the last thing printed, `count` times in all. */
  prompts(count: number, prompt: string): Promise<void> {
    return this.until(
      () => this.text.split(prompt).length - 1 >= count && this.text.endsWith(prompt),
    );
  }

  /** Types each line once the prompt before it is there, then waits for the last prompt. */
  async type(prompt: string, ...lines: string[]): Promise<string> {
    let count = 1;
    await this.prompts(count, prompt);
    for (const line of lines) {
      this.enter(line);
      count += 1;
      await this.prompts(count, prompt);
    }
    return this.text;
  }

  /** Ends the shell and waits for it. */
  async close(): Promise<void> {
    if (!this.exited) this.shell.kill('SIGHUP');
    const deadline = Date.now() + DEADLINE_MS;
    while (!this.exited && Date.now() < deadline) {
      await new Promise((resolve) => setTimeout(resolve, 10));
    }
    this.shell.terminal?.close();
  }
}

/** Runs `use` on a shell in a fresh HOME, then ends the shell and removes the HOME. */
export async function withShell<T>(
  options: ShellSessionOptions,
  use: (session: ShellSession) => Promise<T>,
): Promise<T> {
  const home = makeHome(options.files);
  const session = new ShellSession(home, options);
  try {
    return await use(session);
  } finally {
    await session.close();
    fs.rmSync(home, { recursive: true, force: true });
  }
}
