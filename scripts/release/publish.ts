// Gives one packed package to npm (entry, ADR 083).
//
//   bun scripts/release/publish.ts <system>|webtty <folder> <npm tag>
//
// It ends when npm has taken the package, which is some minutes before npm shows it: available.ts
// waits for that. Each package has a job of its own, so to start the failed ones again never
// gives npm a package twice. `webtty` waits for the packages of all systems first.
// `WEBTTY_CHECKSUM` is what the packing job said.

import { MAIN_PACKAGE, packageOf, SYSTEMS, type System } from '../npm-packages/packages';
import { checkNotBack } from './npm-state';
import {
  ALL_PACKAGES,
  PATIENCE,
  readPacked,
  SYSTEM_PACKAGES,
  waitFor,
  waitForPackages,
} from './packed';

// The message is for the one who releases; where it was thrown is not
process.on('uncaughtException', (error) => {
  console.error(error.message);
  process.exit(1);
});

const [what, folder, npmTag] = process.argv.slice(2);
if (!(what === MAIN_PACKAGE || SYSTEMS.includes(what as System)) || !folder || !npmTag) {
  console.error('usage: publish.ts <system>|webtty <folder> <npm tag>');
  process.exit(1);
}
const name = what === MAIN_PACKAGE ? MAIN_PACKAGE : packageOf(what as System);

/** What npm says when it has the version already, also if it does not show it yet. */
const TAKEN =
  /cannot publish over|previously published|E409|EPUBLISHCONFLICT|already (exists|been published)|being processed/i;

const packed = readPacked(folder);
const id = `${name}@${packed.version}`;
// An old run may be started again
await checkNotBack(packed.parsed, npmTag);
// All of them first: with one wrong file, nothing may go out
const there = await Promise.all(ALL_PACKAGES.map(packed.isThere));
if (there[ALL_PACKAGES.indexOf(name)]) {
  console.log(`${id} is there already, the same file`);
  process.exit(0);
}
if (name === MAIN_PACKAGE) await waitForPackages(packed, SYSTEM_PACKAGES);

const args = ['publish', packed.fileOf(name), '--tag', npmTag, '--access', 'public'];
const child = Bun.spawn(['npm', ...args], { stdout: 'inherit', stderr: 'pipe' });
const said = await new Response(child.stderr).text();
process.stderr.write(said);
const code = await child.exited;
if (code === 0) console.log(`npm has taken ${id}`);
else if (TAKEN.test(said)) console.log(`npm had ${id} already; whether it is this file comes next`);
// When only the answer got lost, it may be there
else
  await waitFor(
    async () => ((await packed.isThere(name)) ? undefined : `npm has not taken ${id}`),
    Math.min(PATIENCE, 20_000),
  );
