// Derived from coder/ghostty-web lib/ghostty.ts (MIT, see LICENSE and PROVENANCE.md in terminal/).
// Reads a wasm file (service, ADR 061), through an injected fetch so its errors can be tested.

/** Reads `path` over the network; tests give their own. */
export type WasmFetch = (path: string) => Promise<Response>;

/** The wasm bytes at `path`. The fetch must succeed and return a non-empty body. */
export async function readWasm(
  path: string,
  fetchWasm: WasmFetch = (url) => fetch(url),
): Promise<ArrayBuffer> {
  const response = await fetchWasm(path);
  if (!response.ok) {
    throw new Error(`Failed to fetch WASM: ${response.status} ${response.statusText}`);
  }
  const bytes = await response.arrayBuffer();
  if (bytes.byteLength === 0) {
    throw new Error(`WASM file is empty (0 bytes). Check path: ${path}`);
  }
  return bytes;
}
