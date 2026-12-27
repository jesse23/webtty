// Parsing the CLI's argv into a command, its arguments and the `--dir` base directory. A pure
// util: no I/O beyond resolving the directory against the working directory (ADR 063).
import path from 'node:path';

/** The commands that open a session in the browser; with no command at all, `go main` runs. */
export const GO_ALIASES: ReadonlySet<string> = new Set(['go', 'a', 'attach', 'open']);

/** A parsed command line. */
export interface CliArgs {
  /** The first argument left after `--dir` is removed, or undefined for a bare `webtty`. */
  command: string | undefined;
  /** The arguments after the command. */
  rest: string[];
  /** The absolute `--dir` value, the working directory for a new session's shell. */
  baseDir: string | undefined;
}

/**
 * Splits the user's arguments (argv without the runtime and script) into a {@link CliArgs}.
 * The first `--dir <path>` may sit anywhere before the command that `run <id>` runs, whose own
 * arguments are left alone; it and its value are removed before the command is read.
 * A trailing `--dir` with no value means the current directory.
 *
 * @param args - `process.argv.slice(2)`.
 */
export function parseArgs(args: readonly string[]): CliArgs {
  const remaining: string[] = [];
  let baseDir: string | undefined;
  for (let i = 0; i < args.length; i++) {
    if (remaining[0] === 'run' && remaining.length === 2 && args[i] !== '--dir') {
      remaining.push(...args.slice(i));
      break;
    }
    if (args[i] === '--dir' && baseDir === undefined) baseDir = path.resolve(args[++i] ?? '.');
    else remaining.push(args[i]);
  }
  const [command, ...rest] = remaining;
  return { command, rest, baseDir };
}
