// webtty (ADR 079), not from upstream.
// The Blood engine's context (object): one wasm instance with its terminal, and the ways its
// exports take and give bytes. The parts of the Blood terminal share it.

type Arg = number | bigint;

/** The exports of Blood's pkg/vt behind the wrapper in `vendor/blood-vt/wrapper/`. */
export interface BloodExports {
  memory: WebAssembly.Memory;
  __wasm_call_ctors?: () => void;
  blood_alloc(size: number, align: number): number;
  blood_free(ptr: number, size: number): void;
  vtw_new(rows: number, cols: number, lines: number): bigint;
  vtw_row_id(terminal: bigint, row: number): bigint;
  vtw_key(...args: number[]): number;
  [name: string]: unknown;
}

/** What an export answers when it has nothing: no such row, or no terminal. */
export const NONE = 0xffffffff;

const ALIGN = 16;

/** A new instance of the wasm, with its constructors run. It imports nothing. */
export async function instantiateBlood(module: WebAssembly.Module): Promise<BloodExports> {
  const instance = await WebAssembly.instantiate(module, {});
  const ex = instance.exports as unknown as BloodExports;
  ex.__wasm_call_ctors?.();
  return ex;
}

/** `size` bytes of the wasm memory. Throws when there are none left: 0 is a place in use. */
function alloc(ex: BloodExports, size: number): number {
  const ptr = ex.blood_alloc(size, ALIGN) >>> 0;
  if (ptr === 0) throw new Error(`Blood pkg/vt: no memory for ${size} bytes`);
  return ptr;
}

/** Calls `use` with `data` copied into the wasm memory, and frees the copy. */
export function withBytes<T>(
  ex: BloodExports,
  data: Uint8Array,
  use: (ptr: number, len: number) => T
): T {
  const size = Math.max(data.length, 1);
  const ptr = alloc(ex, size);
  new Uint8Array(ex.memory.buffer).set(data, ptr);
  try {
    return use(ptr, data.length);
  } finally {
    ex.blood_free(ptr, size);
  }
}

/** A buffer in the wasm memory that is kept between calls and replaced when its size changes. */
export class BloodBuffer {
  ptr = 0;
  size = 0;

  constructor(private readonly ex: BloodExports) {}

  resize(size: number): void {
    if (size === this.size) return;
    this.free();
    if (size === 0) return;
    this.ptr = alloc(this.ex, size);
    this.size = size;
  }

  /** The buffer as 32-bit words, valid until the next call into the wasm. */
  words(): Uint32Array {
    return new Uint32Array(this.ex.memory.buffer, this.ptr, this.size >> 2);
  }

  bytes(): Uint8Array {
    return new Uint8Array(this.ex.memory.buffer, this.ptr, this.size);
  }

  free(): void {
    if (this.ptr) this.ex.blood_free(this.ptr, this.size);
    this.ptr = 0;
    this.size = 0;
  }
}

/** One terminal of the wasm: its handle, its size and how often its content changed. */
export class BloodContext {
  private handle: bigint;
  private readonly decoder = new TextDecoder();
  /** Counts up with every change of the content, so that copies of it know when they are old. */
  generation = 1;

  constructor(
    readonly ex: BloodExports,
    public cols: number,
    public rows: number,
    scrollbackLines: number
  ) {
    this.handle = ex.vtw_new(rows, cols, scrollbackLines);
    if (this.handle === 0n) throw new Error('Blood pkg/vt: no terminal');
  }

  /** Calls an export on this terminal. */
  call(name: string, ...args: Arg[]): number {
    return (this.ex[name] as (...args: Arg[]) => number)(this.handle, ...args) >>> 0;
  }

  /** Calls an export whose last argument is `data`. */
  callWith(name: string, data: Uint8Array): number {
    return withBytes(this.ex, data, (ptr, len) => this.call(name, ptr, len));
  }

  /** The stable id of a screen row, 0n for none. */
  rowId(row: number): bigint {
    return this.ex.vtw_row_id(this.handle, row);
  }

  /** A copy of the `len` bytes that the last call left for the client. */
  take(len: number): Uint8Array<ArrayBuffer> {
    if (len === 0 || len === NONE) return new Uint8Array(0);
    const ptr = alloc(this.ex, len);
    this.call('vtw_copy', ptr, len);
    const out = new Uint8Array(this.ex.memory.buffer, ptr, len).slice();
    this.ex.blood_free(ptr, len);
    return out;
  }

  takeWords(len: number): Uint32Array {
    return new Uint32Array(this.take(len).buffer);
  }

  takeText(len: number): string {
    return this.decoder.decode(this.take(len));
  }

  free(): void {
    if (this.handle) this.call('vtw_free');
    this.handle = 0n;
  }
}
