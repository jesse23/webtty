import { describe, expect, test } from 'bun:test';
import { DEFAULT_WASM_LOADER_DEPS, readWasm, type WasmLoaderDeps } from '../../engine/read-wasm';
import { WASM_PATH } from '../support/wasm';

// How a wasm file is read (ADR 061), through an injected reader and fetch, and its errors.

/** A reader that finds no local file and a fetch that answers from `responses`, recording paths. */
function fakeDeps(respond: (path: string) => Promise<Response>) {
  const fetched: string[] = [];
  const read: string[] = [];
  const deps: WasmLoaderDeps = {
    readFile: async (p) => {
      read.push(p);
      return undefined;
    },
    fetch: (p) => {
      fetched.push(p);
      return respond(p);
    },
  };
  return { deps, fetched, read };
}

describe('readWasm', () => {
  test('a local file is read without a fetch', async () => {
    const bytes = new Uint8Array([1, 2, 3]).buffer;
    const fetched: string[] = [];
    const deps: WasmLoaderDeps = {
      readFile: async () => bytes,
      fetch: async (p) => {
        fetched.push(p);
        return new Response('');
      },
    };
    expect(await readWasm('/x.wasm', deps)).toBe(bytes);
    expect(fetched).toEqual([]);
  });

  test('otherwise the injected fetch is used', async () => {
    const { deps, fetched, read } = fakeDeps(async () => new Response(new Uint8Array([7])));
    expect(new Uint8Array(await readWasm('/blood-vt.wasm', deps))).toEqual(new Uint8Array([7]));
    expect(read).toEqual(['/blood-vt.wasm']);
    expect(fetched).toEqual(['/blood-vt.wasm']);
  });

  test('an empty body is an error naming the path', async () => {
    const { deps } = fakeDeps(async () => new Response(new Uint8Array(0)));
    await expect(readWasm('/empty.wasm', deps)).rejects.toThrow(
      'WASM file is empty (0 bytes). Check path: /empty.wasm',
    );
  });

  test('a failed fetch is an error with its status', async () => {
    const { deps } = fakeDeps(
      async () => new Response('nope', { status: 404, statusText: 'Not Found' }),
    );
    await expect(readWasm('/missing.wasm', deps)).rejects.toThrow(
      'Failed to fetch WASM: 404 Not Found',
    );
  });
});

describe('the production reader', () => {
  test('reads the pinned wasm from disk with Bun.file', async () => {
    const bytes = await DEFAULT_WASM_LOADER_DEPS.readFile(WASM_PATH);
    expect(bytes?.byteLength).toBe(Bun.file(WASM_PATH).size);
  });

  test('a missing file is undefined, for the fetch to try', async () => {
    expect(await DEFAULT_WASM_LOADER_DEPS.readFile('/no/such/blood-vt.wasm')).toBeUndefined();
  });

  test('a path Bun.file cannot open is undefined too', async () => {
    expect(await DEFAULT_WASM_LOADER_DEPS.readFile('\0')).toBeUndefined();
  });

  test('fetches through the global fetch', async () => {
    const server = Bun.serve({
      port: 0,
      fetch: () => new Response(new Uint8Array([9, 9])),
    });
    try {
      const response = await DEFAULT_WASM_LOADER_DEPS.fetch(`http://localhost:${server.port}/w`);
      expect(new Uint8Array(await response.arrayBuffer())).toEqual(new Uint8Array([9, 9]));
    } finally {
      server.stop(true);
    }
  });
});
