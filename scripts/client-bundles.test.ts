import { expect, test } from 'bun:test';
import { buildClientBundles } from './client-bundles';

test("the page's script has none of the Blood engine, and only names its file", async () => {
  const results = await buildClientBundles();
  const [page, blood] = await Promise.all(results.map(({ outputs }) => outputs[0].text()));
  // Every call into Blood's wasm has this prefix
  expect(blood).toContain('vtw_');
  expect(page).not.toContain('vtw_');
  expect(page).toContain('./client-blood.js');
});
