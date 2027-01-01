// The pin record of the vendored Blood pkg/vt wasm: its JSON sidecar, and checking and
// writing it on disk (service over node:fs, ADR 079).

import { createHash } from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';

/** The vendored wasm's file name; the build copies it under the same name. */
export const WASM_FILE = 'blood-vt.wasm';
/** What the folder holds of the licences, in the order the build prints them. */
export const LICENSE_FILES = ['LICENSE', 'THIRD-PARTY-NOTICES.md', 'UNICODE-LICENSE.txt'] as const;

/** The JSON sidecar next to the wasm. */
export interface BloodPin {
  repo: string;
  /** The Blood release whose compiler and source made the wasm. */
  version: string;
  commit: string;
  /** What the build adds to `--release`: none, or `--opt` and a level. */
  flags: string[];
  /** What the compiler and the linker for wasm call themselves; others may give other bytes. */
  compiler: string;
  linker: string;
  /** sha256 over the patches and the wrapper, so that a change in them without a build shows. */
  sources: string;
  file: string;
  size: number;
  sha256: string;
}

export function sha256(bytes: Uint8Array | string): string {
  return createHash('sha256').update(bytes).digest('hex');
}

/** The patches and wrapper files below `dir`, as sorted relative paths. */
export function sourceFiles(dir: string): string[] {
  return ['patches', 'wrapper'].flatMap((sub) =>
    fs
      .readdirSync(path.join(dir, sub))
      .sort()
      .map((file) => `${sub}/${file}`),
  );
}

/** The sidecar's `sources` for what is in `dir` now. */
export function sourcesHash(dir: string): string {
  return sha256(
    sourceFiles(dir)
      .map((file) => `${file} ${sha256(fs.readFileSync(path.join(dir, file)))}\n`)
      .join(''),
  );
}

export function readPin(dir: string): BloodPin {
  return JSON.parse(fs.readFileSync(path.join(dir, `${WASM_FILE}.json`), 'utf8')) as BloodPin;
}

/**
 * The vendored wasm in `dir`, checked against its sidecar.
 *
 * @throws When the wasm, the patches or the wrapper are not the ones of the sidecar.
 */
export function verifiedWasm(dir: string): { pin: BloodPin; wasm: Uint8Array } {
  const pin = readPin(dir);
  const wasm = new Uint8Array(fs.readFileSync(path.join(dir, pin.file)));
  if (wasm.byteLength !== pin.size) {
    throw new Error(`${pin.file}: size ${wasm.byteLength} != sidecar ${pin.size}`);
  }
  const hash = sha256(wasm);
  if (hash !== pin.sha256) {
    throw new Error(`${pin.file}: sha256 ${hash} != sidecar ${pin.sha256}`);
  }
  if (sourcesHash(dir) !== pin.sources) {
    throw new Error(`${pin.file}: patches/ or wrapper/ changed after the build`);
  }
  return { pin, wasm };
}

/** Writes the wasm and its sidecar. */
export function writePin(
  dir: string,
  wasm: Uint8Array,
  from: Pick<BloodPin, 'repo' | 'version' | 'commit' | 'flags' | 'compiler' | 'linker'>,
): BloodPin {
  const pin: BloodPin = {
    ...from,
    sources: sourcesHash(dir),
    file: WASM_FILE,
    size: wasm.byteLength,
    sha256: sha256(wasm),
  };
  fs.writeFileSync(path.join(dir, WASM_FILE), wasm);
  fs.writeFileSync(path.join(dir, `${WASM_FILE}.json`), `${JSON.stringify(pin, null, 2)}\n`);
  return pin;
}
