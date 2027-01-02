// Waits until npm shows what it has taken, as the files of this release (entry, ADR 083).
//
//   bun scripts/release/available.ts systems <folder>
//   bun scripts/release/available.ts webtty <folder> <npm tag>   and npm's tag is on it
//
// It changes nothing, so it can run again at any time.

import { MAIN_PACKAGE } from '../npm-packages/packages';
import { mainTags } from './npm-state';
import { Final, readPacked, SYSTEM_PACKAGES, waitFor, waitForPackages } from './packed';
import { compareVersions, parseVersion } from './version';

// The message is for the one who releases; where it was thrown is not
process.on('uncaughtException', (error) => {
  console.error(error.message);
  process.exit(1);
});

const [what, folder, npmTag] = process.argv.slice(2);
if (!folder || !(what === 'systems' || (what === MAIN_PACKAGE && npmTag))) {
  console.error('usage: available.ts systems <folder> | available.ts webtty <folder> <npm tag>');
  process.exit(1);
}
const packed = readPacked(folder);
if (what === 'systems') {
  await waitForPackages(packed, SYSTEM_PACKAGES);
} else {
  await waitForPackages(packed, [MAIN_PACKAGE]);
  await waitFor(async () => {
    const tags = await mainTags();
    if (npmTag !== 'latest' && tags.latest === packed.version)
      throw new Final(
        `this beta is npm's latest now. Put it back to the version before: npm dist-tag add ${MAIN_PACKAGE}@<version> latest`,
      );
    // A newer one is right too: this run may have been started again later
    const current = parseVersion(tags[npmTag] ?? '');
    if (!current || compareVersions(current, packed.parsed) < 0)
      return `npm's ${npmTag} is ${tags[npmTag]}`;
    console.log(`npm's tags of ${MAIN_PACKAGE}: ${JSON.stringify(tags)}`);
    return undefined;
  });
}
