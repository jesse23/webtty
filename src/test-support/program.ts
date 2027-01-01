// Which webtty the end-to-end tests run: the TypeScript entries, or the program that
// WEBTTY_NATIVE names (ADR 080). A test-support utility module (ADR 062, ADR 064).
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { isWindows, runningUnderBun } from '../runtime';

const src = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');

/** The native webtty to test, or undefined to test the TypeScript one. */
export const NATIVE: string | undefined = process.env.WEBTTY_NATIVE || undefined;

// On Windows, Bun's ConPTY/net.Socket integration doesn't support the pipe handles node-pty
// requires, so the server runs under Node from the build there.
const useNode = isWindows() && runningUnderBun();

/** The command line that runs the CLI; its arguments follow. */
export const CLI_COMMAND: string[] = NATIVE
  ? [NATIVE]
  : [process.execPath, path.join(src, 'cli/index.ts')];

/** The command line that runs the server. */
export const SERVER_COMMAND: string[] = NATIVE
  ? [NATIVE, 'serve']
  : useNode
    ? ['node', path.resolve(src, '../dist/server/index.js')]
    : [process.execPath, path.join(src, 'server/index.ts')];
