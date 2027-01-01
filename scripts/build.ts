// Builds dist/: the server and CLI bundles for Node, the minified browser bundle, the page and
// stylesheet, the verified wasm of the engine, the shell integration scripts and
// THIRD_PARTY_LICENSES (entry, ADR 074, ADR 079, ADR 081). The output names are fixed;
// package.json and the server serve them by name.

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

const clientResult = await Bun.build({
  entrypoints: ['./src/client/index.ts'],
  outdir: './dist',
  target: 'browser',
  format: 'esm',
  minify: true,
  naming: 'client-browser.js',
});

if (!clientResult.success) {
  console.error('Client build failed:');
  for (const log of clientResult.logs) console.error(log);
  process.exit(1);
}

fs.copyFileSync(path.resolve('./src/client/client.html'), path.resolve('./dist/client.html'));
fs.copyFileSync(path.resolve('./src/client/index.css'), path.resolve('./dist/client.css'));

// Nothing is fetched: the committed wasm of the engine is copied, only if it matches its
// sidecar, so the published package needs nothing outside dist/.
const bloodDir = path.resolve('./src/client/vendor/blood');
const blood = verifiedWasm(bloodDir);
fs.writeFileSync(path.resolve('./dist', blood.pin.file), blood.wasm);

// The zsh and bash prompt mark scripts, which the shells read from dist/ (ADR 074). Removed
// first, so that no file of an older build stays.
const shellIntegrationDir = path.resolve('./dist/shell-integration');
fs.rmSync(shellIntegrationDir, { recursive: true, force: true });
fs.cpSync(path.resolve('./native/webtty/shell-integration'), shellIntegrationDir, {
  recursive: true,
});

// The vendored TS has no licence headers, so nothing survives minification; the
// MIT notices for the code in the client bundle and the wasm ship here instead.
const vendorDir = './src/client/vendor/terminal';
fs.writeFileSync(
  path.resolve('./dist/THIRD_PARTY_LICENSES'),
  [
    'ghostty-web (TypeScript bundled in client-browser.js)',
    'https://github.com/coder/ghostty-web',
    '',
    fs.readFileSync(path.resolve(vendorDir, 'LICENSE'), 'utf8').trim(),
    '',
    '---',
    '',
    `Blood pkg/vt (${blood.pin.file}, built with webtty's wrapper)`,
    blood.pin.repo,
    '',
    ...LICENSE_FILES.flatMap((file) => [
      fs.readFileSync(path.join(bloodDir, file), 'utf8').trim(),
      '',
    ]),
  ].join('\n'),
);

const totalFiles = serverResult.outputs.length + clientResult.outputs.length + 6;
console.log(`✓ Build complete (${totalFiles} files)`);
