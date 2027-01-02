import { describe, expect, test } from 'bun:test';
import { readWasm } from '../../engine/read-wasm';
import { WASM_PATH, WASM_URL } from '../support/wasm';

// How a wasm file is read (ADR 061), through an injected fetch, and its errors.

describe('readWasm', () => {
  test('the injected fetch is used', async () => {
    const fetched: string[] = [];
    const bytes = await readWasm('/blood-vt.wasm', async (p) => {
      fetched.push(p);
      return new Response(new Uint8Array([7]));
    });
    expect(new Uint8Array(bytes)).toEqual(new Uint8Array([7]));
    expect(fetched).toEqual(['/blood-vt.wasm']);
  });

  test('an empty body is an error naming the path', async () => {
    await expect(
      readWasm('/empty.wasm', async () => new Response(new Uint8Array(0))),
    ).rejects.toThrow('WASM file is empty (0 bytes). Check path: /empty.wasm');
  });

  test('a failed fetch is an error with its status', async () => {
    const notFound = async () => new Response('nope', { status: 404, statusText: 'Not Found' });
    await expect(readWasm('/missing.wasm', notFound)).rejects.toThrow(
      'Failed to fetch WASM: 404 Not Found',
    );
  });

  test('without one it is the global fetch', async () => {
    expect((await readWasm(WASM_URL)).byteLength).toBe(Bun.file(WASM_PATH).size);
  });
});
