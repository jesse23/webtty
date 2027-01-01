// Derived from coder/ghostty-web lib/ghostty.ts (MIT, see LICENSE and PROVENANCE.md in ghostty-web/).
// Reads a wasm file (service, ADR 061), through an injected file reader and fetch so the
// order and the errors can be tested.

/** How the loader reads a wasm file, so tests can load without the network or the disk. */
export interface WasmLoaderDeps {
  /** A local file's bytes, or undefined when the path is not a readable file. */
  readFile(path: string): Promise<ArrayBuffer | undefined>;
  fetch(path: string): Promise<Response>;
}

/** Reads with `Bun.file` where Bun runs (tests, scripts); the browser has no local files. */
async function readBunFile(path: string): Promise<ArrayBuffer | undefined> {
  if (typeof Bun === 'undefined' || typeof Bun.file !== 'function') return undefined;
  try {
    const file = Bun.file(path);
    if (await file.exists()) return await file.arrayBuffer();
  } catch {
    // Not a readable file path; fetch it instead.
  }
  return undefined;
}

/** The production reader: `Bun.file` when there is one, then the global `fetch`. */
export const DEFAULT_WASM_LOADER_DEPS: WasmLoaderDeps = {
  readFile: readBunFile,
  fetch: (path) => fetch(path),
};

/**
 * The wasm bytes at `path`: a local file if the reader finds one, else a fetch, which
 * must succeed and return a non-empty body.
 */
export async function readWasm(path: string, deps: WasmLoaderDeps): Promise<ArrayBuffer> {
  const local = await deps.readFile(path);
  if (local) return local;
  const response = await deps.fetch(path);
  if (!response.ok) {
    throw new Error(`Failed to fetch WASM: ${response.status} ${response.statusText}`);
  }
  const bytes = await response.arrayBuffer();
  if (bytes.byteLength === 0) {
    throw new Error(`WASM file is empty (0 bytes). Check path: ${path}`);
  }
  return bytes;
}
