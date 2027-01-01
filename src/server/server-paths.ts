// Where the server finds its files: the package root, the client page and bundle, and the shell
// integration scripts. A pure util over an injected `existsSync`; the one module that knows how
// deep src/server and dist/server sit (ADR 062).
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

/** The files the server serves, resolved once at startup. */
export interface ServerPaths {
  /** The package root: the checkout in development, the installed package from npm. */
  projectRoot: string;
  /** The directory holding client.html and the bundle: `dist/` once built, else `src/client/`. */
  clientRoot: string;
  /** The directory with the zsh and bash prompt mark scripts (ADR 074). */
  shellIntegrationDir: string;
}

/** The one filesystem call path resolution makes, injected so tests can lay out either tree. */
export type ExistsSync = (p: string) => boolean;

/**
 * The package root for a module in `src/server/` or in `dist/server/` (the bundled entry):
 * both sit two levels below it.
 *
 * @param moduleDir - The directory of the running server module.
 */
export function projectRootOf(moduleDir: string): string {
  return path.resolve(moduleDir, '..', '..');
}

/**
 * The client directory: `dist/` when the build has put client.html there, else `src/client/`,
 * which serves the unbundled page in a fresh checkout.
 */
export function findClientRoot(projectRoot: string, existsSync: ExistsSync): string {
  const builtDistPath = path.join(projectRoot, 'dist');
  return existsSync(path.join(builtDistPath, 'client.html'))
    ? builtDistPath
    : path.join(projectRoot, 'src', 'client');
}

/**
 * The shell integration scripts: the build's copy in `dist/`, else the source. A missing
 * directory is not an error; a shell then starts without the marks.
 */
export function findShellIntegration(projectRoot: string, existsSync: ExistsSync): string {
  const built = path.join(projectRoot, 'dist', 'shell-integration');
  return existsSync(built)
    ? built
    : path.join(projectRoot, 'native', 'webtty', 'shell-integration');
}

/**
 * Resolves every path the server needs. The production defaults are this module's own
 * directory and the real filesystem.
 */
export function resolveServerPaths(
  moduleDir: string = path.dirname(fileURLToPath(import.meta.url)),
  existsSync: ExistsSync = fs.existsSync,
): ServerPaths {
  const projectRoot = projectRootOf(moduleDir);
  const clientRoot = findClientRoot(projectRoot, existsSync);
  const shellIntegrationDir = findShellIntegration(projectRoot, existsSync);
  return { projectRoot, clientRoot, shellIntegrationDir };
}
