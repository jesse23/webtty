// Writes a first, empty version of each system's package, for the owner to publish by hand
// (entry, ADR 083): npm lets a workflow publish a package only when it is there already.
//
//   bun scripts/release/placeholders.ts <folder>

import fs from 'node:fs';
import path from 'node:path';
import { MAIN_PACKAGE, packageOf, SYSTEMS, systemName } from '../npm-packages/packages';

const VERSION = '0.0.0-placeholder';

const out = process.argv[2];
if (!out) {
  console.error('usage: placeholders.ts <folder>');
  process.exit(1);
}
const root = path.resolve(import.meta.dirname, '../..');
const { license, repository } = JSON.parse(
  fs.readFileSync(path.join(root, 'package.json'), 'utf8'),
);
for (const system of SYSTEMS) {
  const name = packageOf(system);
  const folder = path.join(out, system);
  const description = `Placeholder, with nothing in it. It will have the program of ${MAIN_PACKAGE} for ${systemName(system)}`;
  const manifest = { name, version: VERSION, description, license, repository, files: [] };
  fs.mkdirSync(folder, { recursive: true });
  fs.writeFileSync(path.join(folder, 'package.json'), `${JSON.stringify(manifest, null, 2)}\n`);
  fs.writeFileSync(path.join(folder, 'README.md'), `# ${name}\n\n${description}.\n`);
  console.log(`${folder}: ${name}@${VERSION}`);
}
