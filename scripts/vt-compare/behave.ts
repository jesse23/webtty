// Prints what Ghostty's libghostty-vt and Blood's pkg/vt answer differently (CLI entry, ADR 079).
//
//   bun scripts/vt-compare/behave.ts [another blood-vt.wasm]

import { CASES } from './cases';
import { differences } from './differences';
import { enginePair } from './engines';

const found = differences(CASES, await enginePair(process.argv[2]));
for (const { name, ghostty, blood } of found) {
  console.log(`${name}\n   ghostty ${ghostty.slice(0, 300)}\n   blood   ${blood.slice(0, 300)}`);
}
console.log(`${CASES.length - found.length} same, ${found.length} different`);
