// Builds dist/, which the native program has built in (build-native.ts): the minified browser
// bundle, the page and stylesheet, the verified wasm of the engine, the shell integration scripts
// and THIRD_PARTY_LICENSES (entry, ADR 074, ADR 079, ADR 081). The program serves them by name.

import fs from 'node:fs';
import path from 'node:path';
import { LICENSE_FILES, verifiedWasm } from './blood-vt/pin';

// So that no file of an older build stays and gets into the program
fs.rmSync('./dist', { recursive: true, force: true });

const result = await Bun.build({
  entrypoints: ['./src/client/index.ts'],
  outdir: './dist',
  target: 'browser',
  format: 'esm',
  minify: true,
  naming: 'client-browser.js',
});

if (!result.success) {
  console.error('Client build failed:');
  for (const log of result.logs) console.error(log);
  process.exit(1);
}

fs.copyFileSync(path.resolve('./src/client/client.html'), path.resolve('./dist/client.html'));
fs.copyFileSync(path.resolve('./src/client/index.css'), path.resolve('./dist/client.css'));

// Nothing is fetched: the committed wasm of the engine is copied, only if it matches its
// sidecar, so the page needs nothing outside dist/.
const bloodDir = path.resolve('./src/client/vendor/blood-vt');
const blood = verifiedWasm(bloodDir);
fs.writeFileSync(path.resolve('./dist', blood.pin.file), blood.wasm);

// The zsh and bash prompt mark scripts, which the shells read from dist/ (ADR 074).
const shellIntegrationDir = path.resolve('./dist/shell-integration');
fs.cpSync(path.resolve('./native/webtty/shell-integration'), shellIntegrationDir, {
  recursive: true,
});

// The terminal's TS has no licence headers, so nothing survives minification; the
// MIT notices for the code in the client bundle and the wasm ship here instead.
const terminalDir = './src/client/terminal';
fs.writeFileSync(
  path.resolve('./dist/THIRD_PARTY_LICENSES'),
  [
    'ghostty-web (TypeScript bundled in client-browser.js)',
    'https://github.com/coder/ghostty-web',
    '',
    fs.readFileSync(path.resolve(terminalDir, 'LICENSE'), 'utf8').trim(),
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

const totalFiles = result.outputs.length + 6;
console.log(`✓ Build complete (${totalFiles} files)`);
