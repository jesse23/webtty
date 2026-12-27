// Vendors and verifies Ghostty's official libghostty-vt wasm (ReleaseSmall) into
// src/client/vendor/ghostty-vt/ (CLI entry, ADR 041, ADR 059, ADR 077). The work lives in
// scripts/ghostty-vt/; this file parses the flags and reports.
//
//   bun scripts/update-ghostty-vt.ts --version X.Y.Z  fetch and verify a new pin (network)
//   bun scripts/update-ghostty-vt.ts --verify         re-check the committed pin (offline)
//   bun scripts/update-ghostty-vt.ts --check          look for a newer release (network);
//     with GITHUB_REPOSITORY and GITHUB_TOKEN set, as in CI, open an issue for it

import fs from 'node:fs';
import path from 'node:path';
import { inspectWasm } from './ghostty-vt/inspect-wasm';
import { newerRelease, reportRelease } from './ghostty-vt/new-release';
import { fetchRelease, type ReleaseFetchDeps, releaseFetchDeps } from './ghostty-vt/release-fetch';
import {
  GHOSTTY_MINISIGN_PUBKEY,
  type Sidecar,
  verifyPinned,
  WASM_FILE,
  writePin,
} from './ghostty-vt/sidecar';

// The vendor test (src/client/vendor/tests/ghostty-vt.test.ts) imports these from here.
export type { MinisigResult } from './ghostty-vt/minisign';
export { sha256, verifyMinisign } from './ghostty-vt/minisign';
export type { Sidecar } from './ghostty-vt/sidecar';
export { GHOSTTY_MINISIGN_PUBKEY, verifyPinned, WASM_FILE } from './ghostty-vt/sidecar';
export { inspectWasm };

/** Where the pin lives: the vendored, untouched official wasm. */
export const VENDOR_DIR = path.resolve(
  import.meta.dir,
  '..',
  'src',
  'client',
  'vendor',
  'ghostty-vt',
);

/** Where the CLI writes and what it prints through; tests pass a tmp dir and fakes. */
export interface CliDeps {
  dir: string;
  log(line: string): void;
  error(line: string): void;
  fetch: Partial<ReleaseFetchDeps>;
  /** The repository `--check` opens an issue in; without it, it only prints. */
  repository?: string;
}

/** Fetches, verifies and writes the pin for the stable release `version`. */
export async function update(version: string, deps: CliDeps): Promise<void> {
  const pin = await fetchRelease(version, releaseFetchDeps(deps.fetch));
  writePin(deps.dir, pin);
  deps.log(`wrote ${WASM_FILE}{,.minisig,.json} and LICENSE for ${version} to ${deps.dir}`);
  deps.log('Update PROVENANCE.md, then follow the upgrade steps in ADR 077.');
}

/** Re-checks the committed pin offline and prints what it verified. */
export async function verify(deps: CliDeps): Promise<void> {
  const { sidecar, sig } = verifyPinned(deps.dir, GHOSTTY_MINISIGN_PUBKEY);
  if (sidecar.publicKey !== GHOSTTY_MINISIGN_PUBKEY) {
    throw new Error(`sidecar key ${sidecar.publicKey} != ${GHOSTTY_MINISIGN_PUBKEY}`);
  }
  const wasm = await inspectWasm(
    new Uint8Array(fs.readFileSync(path.join(deps.dir, sidecar.file))),
  );
  deps.log(
    `OK ${sidecar.file} ${sidecar.sha256}, libghostty-vt ${sidecar.version}, ${wasm.buildInfo.optimize}, ` +
      `signed by ${sig.keyId} (${sig.trustedComment})`,
  );
}

/** Looks for a stable release newer than the pin, and reports it if there is a repository. */
export async function check(deps: CliDeps): Promise<void> {
  const text = fs.readFileSync(path.join(deps.dir, `${WASM_FILE}.json`), 'utf8');
  const { version: pinned } = JSON.parse(text) as Sidecar;
  const { fetch, token } = releaseFetchDeps(deps.fetch);
  const version = await newerRelease({ fetch, token, pinned });
  if (!version) {
    deps.log(`libghostty-vt ${pinned} is the newest stable release`);
    return;
  }
  deps.log(`libghostty-vt ${version} is out, webtty pins ${pinned}`);
  const { repository } = deps;
  if (!repository) return;
  const issue = await reportRelease(version, { fetch, token, pinned, repository });
  deps.log(`${issue.created ? 'opened' : 'already reported in'} ${issue.url}`);
}

/** Runs the CLI on `args` and returns its exit code: 0, or 1 after printing the error. */
export async function runCli(args: string[], overrides: Partial<CliDeps> = {}): Promise<number> {
  const deps: CliDeps = {
    dir: VENDOR_DIR,
    log: (line) => console.log(line),
    error: (line) => console.error(line),
    fetch: {},
    repository: process.env.GITHUB_REPOSITORY,
    ...overrides,
  };
  const versionAt = args.indexOf('--version');
  try {
    if (args.includes('--verify')) await verify(deps);
    else if (args.includes('--check')) await check(deps);
    else if (versionAt >= 0 && args[versionAt + 1])
      await update(args[versionAt + 1] as string, deps);
    else throw new Error('usage: update-ghostty-vt.ts --version <x.y.z> | --verify | --check');
    return 0;
  } catch (err) {
    deps.error(`error: ${(err as Error).message}`);
    return 1;
  }
}

if (import.meta.main) {
  const code = await runCli(process.argv.slice(2));
  if (code !== 0) process.exit(code);
}
