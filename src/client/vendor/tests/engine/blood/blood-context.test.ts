import { describe, expect, test } from 'bun:test';
import {
  BloodBuffer,
  BloodContext,
  NONE,
  withBytes,
} from '../../../ghostty-web/engine/blood/blood-context';
import { bloodExports } from '../../support/wasm';

describe('BloodContext', () => {
  test('throws when the wasm gives no terminal', async () => {
    const ex = { ...(await bloodExports()), vtw_new: () => 0n };
    expect(() => new BloodContext(ex, 10, 2, 100)).toThrow('no terminal');
  });

  test('takes the bytes a call left, and none for no answer', async () => {
    const ctx = new BloodContext(await bloodExports(), 10, 2, 100);
    expect(ctx.take(0)).toHaveLength(0);
    expect(ctx.take(NONE)).toHaveLength(0);
    ctx.callWith('vtw_write', new TextEncoder().encode('e\u0301'));
    expect(ctx.takeText(ctx.call('vtw_grapheme', 0, 0))).toBe('e\u0301');
  });

  test('can be freed twice', async () => {
    const ctx = new BloodContext(await bloodExports(), 10, 2, 100);
    ctx.free();
    expect(() => ctx.free()).not.toThrow();
  });
});

describe('the wasm memory', () => {
  test('withBytes gives the call a copy, and frees it when the call throws', async () => {
    const ex = await bloodExports();
    const seen = withBytes(ex, Uint8Array.of(1, 2, 3), (ptr, len) => [
      ...new Uint8Array(ex.memory.buffer, ptr, len),
    ]);
    expect(seen).toEqual([1, 2, 3]);
    const freed: number[] = [];
    const spy = { ...ex, blood_free: (ptr: number) => freed.push(ptr) };
    const fail = () => {
      throw new Error('failed');
    };
    expect(() => withBytes(spy as never, new Uint8Array(0), fail)).toThrow('failed');
    expect(freed).toHaveLength(1);
  });

  test('a buffer keeps its place until its size changes', async () => {
    const buffer = new BloodBuffer(await bloodExports());
    buffer.resize(64);
    const { ptr } = buffer;
    buffer.resize(64);
    expect(buffer.ptr).toBe(ptr);
    expect(buffer.words()).toHaveLength(16);
    expect(buffer.bytes()).toHaveLength(64);
    buffer.free();
    expect([buffer.ptr, buffer.size]).toEqual([0, 0]);
  });

  describe('with no memory left', () => {
    /** The wasm with an allocator that fails, and what its start holds. */
    async function full() {
      const real = await bloodExports();
      const start = () => [...new Uint8Array(real.memory.buffer, 0, 64)];
      return { ex: { ...real, blood_alloc: () => 0 }, real, start, before: start() };
    }

    test('withBytes throws before it writes or calls', async () => {
      const { ex, start, before } = await full();
      const use = () => {
        throw new Error('called');
      };
      expect(() => withBytes(ex, new Uint8Array(64).fill(7), use)).toThrow(
        'no memory for 64 bytes',
      );
      expect(start()).toEqual(before);
    });

    test('a buffer throws, and is empty afterwards', async () => {
      const { ex } = await full();
      const buffer = new BloodBuffer(ex);
      expect(() => buffer.resize(64)).toThrow('no memory for 64 bytes');
      expect([buffer.ptr, buffer.size]).toEqual([0, 0]);
    });

    test('taking an answer throws', async () => {
      const { ex, real } = await full();
      const ctx = new BloodContext({ ...ex, blood_alloc: real.blood_alloc }, 10, 2, 100);
      ctx.callWith('vtw_write', new TextEncoder().encode('\x1b[c'));
      ctx.ex.blood_alloc = ex.blood_alloc;
      expect(() => ctx.take(ctx.call('vtw_events'))).toThrow('no memory for');
    });

    test('the real allocator gives 0 when it has none', async () => {
      const ex = await bloodExports();
      expect(() => new BloodBuffer(ex).resize(3 * 1024 ** 3)).toThrow('no memory for');
    });
  });
});
