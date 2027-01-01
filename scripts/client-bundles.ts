// The browser bundles: the page's script, and the Blood engine's code in a file of its own,
// which the page imports only when its address asks for it (service over Bun.build, ADR 079).

import path from 'node:path';

const CLIENT = path.resolve(import.meta.dir, '../src/client');
const BLOOD_BUNDLE = 'client-blood.js';

/**
 * Builds both, into `outdir` if one is given. Two bundles and no splitting: that would move
 * what both use into a third file, for every page to load.
 */
export function buildClientBundles(outdir?: string) {
  const bundles = [
    { entry: path.join(CLIENT, 'index.ts'), naming: 'client-browser.js' },
    { entry: path.join(CLIENT, 'vendor/blood/blood.ts'), naming: BLOOD_BUNDLE },
  ];
  return Promise.all(
    bundles.map(({ entry, naming }) =>
      Bun.build({
        entrypoints: [entry],
        outdir,
        target: 'browser',
        format: 'esm',
        minify: true,
        naming,
        plugins: [
          {
            name: 'blood-in-its-own-file',
            setup(build) {
              build.onResolve({ filter: /^\.\/blood$/ }, ({ kind }) =>
                kind === 'dynamic-import'
                  ? { path: `./${BLOOD_BUNDLE}`, external: true }
                  : undefined,
              );
            },
          },
        ],
      }),
    ),
  );
}
