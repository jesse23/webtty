import { describe, expect, test } from 'bun:test';
import fs from 'node:fs';
import path from 'node:path';
import { LICENSE_FILES, verifiedWasm } from '../../../../../scripts/blood-vt/pin';
import { RELEASE, VENDOR_DIR } from '../../../../../scripts/build-blood-vt';

describe('vendored blood-vt.wasm', () => {
  const { pin, wasm } = verifiedWasm(VENDOR_DIR);

  test('is the release that the build script pins', () => {
    expect(pin).toMatchObject(RELEASE);
    const provenance = fs.readFileSync(path.join(VENDOR_DIR, 'PROVENANCE.md'), 'utf8');
    expect(provenance).toContain(`**${RELEASE.version}**, commit \`${RELEASE.commit}\``);
    for (const tool of [pin.compiler, pin.linker]) expect(provenance).toContain(`\`${tool}\``);
  });

  test('imports nothing and exports the wrapper', async () => {
    const module = await WebAssembly.compile(new Uint8Array(wasm));
    expect(WebAssembly.Module.imports(module)).toEqual([]);
    const names = WebAssembly.Module.exports(module).map((e) => e.name);
    expect(names).toEqual(expect.arrayContaining(['memory', 'blood_alloc', 'vtw_new', 'vtw_key']));
  });

  test('has its licences beside it', () => {
    for (const file of LICENSE_FILES) {
      expect(fs.statSync(path.join(VENDOR_DIR, file)).size).toBeGreaterThan(0);
    }
  });
});
