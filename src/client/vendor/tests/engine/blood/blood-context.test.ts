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
});
