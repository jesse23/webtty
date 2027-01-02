// The SPEC's import rules, one entry per rule in a table, checked against every import
// in the tree (util, ADR 059; the rules are in harness/specs/architecture.md).

import {
  type ImportRef,
  isNodeBuiltin,
  isRelative,
  resolveImport,
  scanImports,
} from './import-scan';
import {
  BLOOD_ROOT,
  ENGINE_ROOT,
  isTestCode,
  isTestFile,
  type Layer,
  LIFECYCLE_ROOT,
  layerOf,
  type RuleId,
  type SourceFile,
  VENDOR_ENTRIES,
  VENDOR_ROOT,
  type Violation,
} from './source-file';

/** What a rule sees of one import: who imports, the import, and where it points. */
export interface ImportSite {
  from: string;
  ref: ImportRef;
  /** The resolved repo path for a relative import, else the specifier itself. */
  target: string;
}

interface ImportRule {
  id: RuleId;
  /** Test code is exempt from every rule but the test-import one */
  appliesToTests: boolean;
  /** A message when the import breaks the rule, else null. */
  broken(site: ImportSite): string | null;
}

/**
 * The facades a part of the terminal must not import, even as a type: a part sees the narrow
 * interfaces, so it never depends on a facade class and no runtime cycle can form (ADR 061).
 */
export const VENDOR_FACADES = new Set(
  [
    'terminal.ts',
    'render/renderer.ts',
    'input/input-handler.ts',
    'selection/selection-manager.ts',
  ].map((name) => `${VENDOR_ROOT}${name}`),
);

/** Who may import a facade: `Terminal`, which makes them, and the barrel. */
const FACADE_USERS = new Set(['terminal.ts', 'index.ts'].map((name) => `${VENDOR_ROOT}${name}`));
/** What each tree below the app may import; a file is in the first whose root fits. */
const VENDOR_MAY_IMPORT: readonly (readonly [root: string, allowed: readonly string[]])[] = [
  [VENDOR_ROOT, [VENDOR_ROOT, ENGINE_ROOT, LIFECYCLE_ROOT]],
  [BLOOD_ROOT, [BLOOD_ROOT, ENGINE_ROOT]],
  [ENGINE_ROOT, [ENGINE_ROOT]],
  [LIFECYCLE_ROOT, [LIFECYCLE_ROOT]],
];
const treeOf = (file: string) => VENDOR_MAY_IMPORT.find(([root]) => file.startsWith(root));
const FEATURE_RE = /^src\/client\/features\/([^/]+)\//;
// The client layers features build on; only the composition root sits above features.
const BELOW_FEATURES_RE = /^src\/client\/(app|connection|layout)\//;
const COMPOSITION_ROOT = 'src/client/app/start-client.ts';
const BROWSER_SIDE: Layer[] = ['client', 'vendor'];

function isBrowserSide(file: string): boolean {
  return BROWSER_SIDE.includes(layerOf(file));
}

/** The import rules, in the order the SPEC lists them. */
export const IMPORT_RULES: ImportRule[] = [
  {
    id: 'client-node',
    appliesToTests: false,
    broken: ({ from, ref }) =>
      isBrowserSide(from) && isNodeBuiltin(ref.specifier)
        ? `imports the Node module '${ref.specifier}'`
        : null,
  },
  {
    id: 'client-outside',
    appliesToTests: false,
    broken: ({ from, ref, target }) =>
      isBrowserSide(from) && isRelative(ref.specifier) && !target.startsWith('src/client/')
        ? `imports ${target}; the page is built from src/client alone`
        : null,
  },
  {
    id: 'vendor-outside',
    appliesToTests: false,
    broken: ({ from, ref, target }) => {
      const tree = treeOf(from);
      if (!tree || isNodeBuiltin(ref.specifier)) return null;
      const [root, allowed] = tree;
      if (isRelative(ref.specifier) && allowed.includes(treeOf(target)?.[0] ?? '')) return null;
      return `imports ${target}; ${root} imports only from ${allowed.join(' and ')}`;
    },
  },
  {
    id: 'vendor-deep',
    appliesToTests: false,
    broken: ({ from, ref, target }) =>
      layerOf(from) === 'client' &&
      isRelative(ref.specifier) &&
      (target.startsWith(VENDOR_ROOT) || target.startsWith(ENGINE_ROOT)) &&
      !VENDOR_ENTRIES.includes(target)
        ? `imports ${target}; app code imports it through ${VENDOR_ENTRIES.join(' and ')} only`
        : null,
  },
  {
    id: 'feature-feature',
    appliesToTests: false,
    broken: ({ from, target }) => {
      const own = FEATURE_RE.exec(from)?.[1];
      const other = FEATURE_RE.exec(target)?.[1];
      return own && other && own !== other ? `feature '${own}' imports feature '${other}'` : null;
    },
  },
  {
    id: 'below-feature',
    appliesToTests: false,
    broken: ({ from, target }) =>
      BELOW_FEATURES_RE.test(from) && from !== COMPOSITION_ROOT && FEATURE_RE.test(target)
        ? `imports ${target}; app/, connection/ and layout/ sit below the features`
        : null,
  },
  {
    id: 'facade-import',
    appliesToTests: false,
    broken: ({ from, target }) =>
      from.startsWith(VENDOR_ROOT) && !FACADE_USERS.has(from) && VENDOR_FACADES.has(target)
        ? `imports the facade ${target}; parts import the narrow interfaces`
        : null,
  },
  {
    id: 'test-import',
    appliesToTests: true,
    broken: ({ target }) =>
      isTestFile(target) || target.endsWith('.test')
        ? `imports the test file ${target}; shared test code lives in test-support/`
        : null,
  },
];

/** Every import that breaks an import rule, keyed `<rule> <file> -> <target>`. */
export function checkImports(files: readonly SourceFile[]): Violation[] {
  const known = new Set(files.map((file) => file.path));
  const violations: Violation[] = [];
  for (const file of files) {
    const testCode = isTestCode(file.path);
    for (const ref of scanImports(file.text)) {
      const target = resolveImport(file.path, ref.specifier, known) ?? ref.specifier;
      const site = { from: file.path, ref, target };
      for (const rule of IMPORT_RULES) {
        if (testCode && !rule.appliesToTests) continue;
        const message = rule.broken(site);
        if (message === null) continue;
        violations.push({
          rule: rule.id,
          file: file.path,
          key: `${rule.id} ${file.path} -> ${target}`,
          message: `${file.path}:${ref.line} ${message}`,
        });
      }
    }
  }
  return violations;
}
