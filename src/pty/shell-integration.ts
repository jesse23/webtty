// Which arguments and environment make a zsh or bash session load webtty's prompt marks
// (OSC 133) after the user's own startup files (ADR 074). A util over an injected platform,
// environment and filesystem; the scripts it points at are in native/webtty/shell-integration/.
import fs from 'node:fs';
import path from 'node:path';

/** What to add to a shell's start: arguments, and environment layered over the config's `env`. */
export interface ShellStart {
  args: string[];
  env: Record<string, string>;
}

/** Decides a shell's {@link ShellStart}; the server passes one to its sessions. */
export type IntegrateShell = (shell: string, env: Record<string, string>) => ShellStart;

/** What {@link shellStart} reads from outside its arguments; a test passes fakes. */
export interface ShellIntegrationDeps {
  /** `process.platform`; nothing is injected on Windows. */
  platform: string;
  /** The server's own environment, which the shell inherits. */
  baseEnv: Record<string, string | undefined>;
  /** The text of a file, or `undefined` if it cannot be read. */
  readText: (file: string) => string | undefined;
}

/** The system-wide file zsh reads before the user's `.zshenv`, in the places builds put it. */
const SYSTEM_ZSHENV = ['/etc/zshenv', '/etc/zsh/zshenv'];

/** The file's text, or `undefined` for any reason it cannot be read. */
function readTextFile(file: string): string | undefined {
  try {
    return fs.readFileSync(file, 'utf8');
  } catch {
    return undefined;
  }
}

/** Reads {@link ShellIntegrationDeps} from the live process. */
export function liveShellIntegrationDeps(): ShellIntegrationDeps {
  return { platform: process.platform, baseEnv: process.env, readText: readTextFile };
}

/**
 * The start of an interactive, non-login `shell` with webtty's prompt marks, or an empty one
 * where they cannot be added safely: on Windows, for any shell but zsh and bash, and when the
 * script is not readable now (a package removed or replaced while the server runs), since zsh
 * would then miss the user's `.zshenv`.
 *
 * @param shell - The configured shell, a path or a name.
 * @param env - The config's `env`, which wins over the server's own environment.
 * @param dir - The directory with the scripts ({@link ServerPaths.shellIntegrationDir}).
 */
export function shellStart(
  shell: string,
  env: Record<string, string>,
  dir: string,
  deps: ShellIntegrationDeps = liveShellIntegrationDeps(),
): ShellStart {
  const none: ShellStart = { args: [], env: {} };
  if (deps.platform === 'win32') return none;
  const name = path.posix.basename(shell);

  if (name === 'bash') {
    const rcfile = path.join(dir, 'bash', 'webtty.bash');
    return deps.readText(rcfile) === undefined ? none : { args: ['--rcfile', rcfile], env: {} };
  }

  if (name === 'zsh') {
    const zdotdir = path.join(dir, 'zsh');
    if (deps.readText(path.join(zdotdir, '.zshenv')) === undefined) return none;
    // A system zshenv that reads or sets ZDOTDIR, or turns startup files off (NO_RCS), runs
    // before webtty's .zshenv and would act on webtty's value.
    // Comments do not count: Debian's own file names NO_RCS in one.
    const code = (file: string) => (deps.readText(file) ?? '').replace(/(^|\s)#.*$/gm, '');
    if (SYSTEM_ZSHENV.some((file) => /zdotdir|rcs/i.test(code(file)))) return none;
    const original = env.ZDOTDIR ?? deps.baseEnv.ZDOTDIR;
    return {
      args: [],
      env: {
        ZDOTDIR: zdotdir,
        // Left out when unset, so the script can tell an unset ZDOTDIR from an empty one.
        ...(original !== undefined && { WEBTTY_ZDOTDIR: original }),
      },
    };
  }

  return none;
}
