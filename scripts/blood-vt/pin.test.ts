import { afterEach, beforeEach, describe, expect, test } from 'bun:test';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { sha256, sourceFiles, verifiedWasm, WASM_FILE, writePin } from './pin';

const FROM = {
  repo: 'https://example.com/blood',
  version: '1.2.3',
  commit: 'c0',
  flags: [],
  compiler: 'blood 1.2.3',
  linker: 'LLD 1.0',
};
const WASM = new Uint8Array([0, 97, 115, 109]);
let dir: string;

beforeEach(() => {
  dir = fs.mkdtempSync(path.join(os.tmpdir(), 'blood-pin-'));
  for (const [file, text] of [
    ['patches/a.patch', 'diff'],
    ['wrapper/w.blood', 'fn'],
    ['wrapper/package.blood', 'Package'],
  ]) {
    fs.mkdirSync(path.join(dir, path.dirname(file)), { recursive: true });
    fs.writeFileSync(path.join(dir, file), text);
  }
});
afterEach(() => fs.rmSync(dir, { recursive: true, force: true }));

describe('the blood-vt pin', () => {
  test('reads back what it wrote', () => {
    const written = writePin(dir, WASM, FROM);
    expect(written).toMatchObject({ ...FROM, file: WASM_FILE, size: 4, sha256: sha256(WASM) });
    expect(verifiedWasm(dir)).toEqual({ pin: written, wasm: WASM });
  });

  test('covers the patches and the wrapper in a fixed order', () => {
    expect(sourceFiles(dir)).toEqual([
      'patches/a.patch',
      'wrapper/package.blood',
      'wrapper/w.blood',
    ]);
  });

  test.each([
    ['a wasm of another size', WASM_FILE, 'x', 'size 1'],
    ['another wasm of the same size', WASM_FILE, 'abcd', 'sha256'],
    ['a patch changed after the build', 'patches/a.patch', 'other', 'changed after the build'],
    ['a new file in the wrapper', 'wrapper/new.blood', 'fn', 'changed after the build'],
  ])('refuses %s', (_, file, text, message) => {
    writePin(dir, WASM, FROM);
    fs.writeFileSync(path.join(dir, file), text);
    expect(() => verifiedWasm(dir)).toThrow(message);
  });
});
