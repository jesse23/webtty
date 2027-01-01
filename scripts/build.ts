// Builds dist/: the server and CLI bundles for Node, the minified browser bundles, the page
// and stylesheet, the verified libghostty-vt and Blood wasm, the shell integration scripts and
// THIRD_PARTY_LICENSES (entry, ADR 042, ADR 047, ADR 074, ADR 079). The output names are fixed;
// package.json and the server serve them by name.

import { createHash } from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { LICENSE_FILES, verifiedWasm } from './blood-vt/pin';

const serverResult = await Bun.build({
  entrypoints: ['./src/server/index.ts', './src/cli/index.ts'],
  outdir: './dist',
  target: 'node',
  format: 'esm',
  sourcemap: 'external',
  external: ['@lydell/node-pty', 'ws'],
  banner: '#!/usr/bin/env node\n',
});

if (!serverResult.success) {
  console.error('Server build failed:');
  for (const log of serverResult.logs) console.error(log);
  process.exit(1);
}

// The page's script, and the Blood engine's code in a file of its own, which the page imports
// only when its address asks for it (ADR 079). Two bundles and no splitting: that would move
// what both use into a third file, for every page to load.
const BLOOD_BUNDLE = 'client-blood.js';
const clientResults = await Promise.all(
  [
    { entry: './src/client/index.ts', naming: 'client-browser.js' },
    { entry: './src/client/vendor/ghostty-web/blood.ts', naming: BLOOD_BUNDLE },
  ].map(({ entry, naming }) =>
    Bun.build({
      entrypoints: [entry],
      outdir: './dist',
      target: 'browser',
      format: 'esm',
      minify: true,
      naming,
      plugins: [
        {
          name: 'blood-in-its-own-file',
          setup(build) {
            build.onResolve({ filter: /^\.\/blood$/ }, ({ kind }) =>
              kind === 'dynamic-import' ? { path: `./${BLOOD_BUNDLE}`, external: true } : undefined,
            );
          },
        },
      ],
    }),
  ),
);

for (const { success, logs } of clientResults) {
  if (success) continue;
  console.error('Client build failed:');
  for (const log of logs) console.error(log);
  process.exit(1);
}

fs.copyFileSync(path.resolve('./src/client/client.html'), path.resolve('./dist/client.html'));
fs.copyFileSync(path.resolve('./src/client/index.css'), path.resolve('./dist/client.css'));

// The vendored ghostty-web TypeScript is bundled into client-browser.js; the official
// libghostty-vt wasm it runs (ADR 042, ADR 047) ships next to it in dist/ so the
// published package needs nothing outside dist/. Nothing is fetched: the committed
// wasm is copied only if it matches its sidecar's size and sha256.
const officialDir = './src/client/vendor/ghostty-vt';
const officialSidecar = JSON.parse(
  fs.readFileSync(path.resolve(officialDir, 'ghostty-vt-small.wasm.json'), 'utf8'),
) as { file: string; size: number; sha256: string };
const officialWasm = fs.readFileSync(path.resolve(officialDir, officialSidecar.file));
const officialSha256 = createHash('sha256').update(officialWasm).digest('hex');
if (officialWasm.byteLength !== officialSidecar.size || officialSha256 !== officialSidecar.sha256) {
  console.error(
    `${officialDir}/${officialSidecar.file} does not match its sidecar: ` +
      `${officialWasm.byteLength} bytes, sha256 ${officialSha256}; ` +
      `expected ${officialSidecar.size} bytes, sha256 ${officialSidecar.sha256}`,
  );
  process.exit(1);
}
fs.writeFileSync(path.resolve('./dist', officialSidecar.file), officialWasm);

// The other engine's wasm, which a page loads only when its address asks for it (ADR 079).
const bloodDir = path.resolve('./src/client/vendor/blood-vt');
const blood = verifiedWasm(bloodDir);
fs.writeFileSync(path.resolve('./dist', blood.pin.file), blood.wasm);

// The zsh and bash prompt mark scripts, which the shells read from dist/ (ADR 074). Removed
// first, so that no file of an older build stays.
const shellIntegrationDir = path.resolve('./dist/shell-integration');
fs.rmSync(shellIntegrationDir, { recursive: true, force: true });
fs.cpSync(path.resolve('./src/pty/shell-integration'), shellIntegrationDir, { recursive: true });

// The vendored TS has no licence headers, so nothing survives minification; the
// MIT notices for the code in the client bundles and the wasm ship here instead.
const vendorDir = './src/client/vendor/ghostty-web';
fs.writeFileSync(
  path.resolve('./dist/THIRD_PARTY_LICENSES'),
  [
    'ghostty-web (TypeScript bundled in client-browser.js and client-blood.js)',
    'https://github.com/coder/ghostty-web',
    '',
    fs.readFileSync(path.resolve(vendorDir, 'LICENSE'), 'utf8').trim(),
    '',
    '---',
    '',
    `Ghostty libghostty-vt (${officialSidecar.file}, unmodified official build)`,
    'https://github.com/ghostty-org/ghostty',
    '',
    fs.readFileSync(path.resolve(officialDir, 'LICENSE'), 'utf8').trim(),
    '',
    '---',
    '',
    'ghostty-vt-js (fn-table.ts, bundled in client-browser.js)',
    'https://github.com/gkoreli/ghostty-vt-js',
    '',
    fs.readFileSync(path.resolve(vendorDir, 'LICENSE.ghostty-vt-js'), 'utf8').trim(),
    '',
    '---',
    '',
    `Blood pkg/vt (${blood.pin.file}, built with webtty's patch)`,
    blood.pin.repo,
    '',
    ...LICENSE_FILES.flatMap((file) => [
      fs.readFileSync(path.join(bloodDir, file), 'utf8').trim(),
      '',
    ]),
  ].join('\n'),
);

const clientFiles = clientResults.flatMap(({ outputs }) => outputs).length;
const totalFiles = serverResult.outputs.length + clientFiles + 7;
console.log(`✓ Build complete (${totalFiles} files)`);
