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
  LIFECYCLE_ROOT,
  layerOf,
  PUBLIC_ENTRIES,
  type RuleId,
  type SourceFile,
  TERMINAL_ROOT,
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
export const FACADES = new Set(
  [
    'terminal.ts',
    'render/renderer.ts',
    'input/input-handler.ts',
    'selection/selection-manager.ts',
  ].map((name) => `${TERMINAL_ROOT}${name}`),
);

/** Who may import a facade: `Terminal`, which makes them, and the barrel. */
const FACADE_USERS = new Set(['terminal.ts', 'index.ts'].map((name) => `${TERMINAL_ROOT}${name}`));
/** What each folder below the app may import; a file is in the first whose root fits. */
const MAY_IMPORT: readonly (readonly [root: string, allowed: readonly string[]])[] = [
  [TERMINAL_ROOT, [TERMINAL_ROOT, ENGINE_ROOT, LIFECYCLE_ROOT]],
  [BLOOD_ROOT, [BLOOD_ROOT, ENGINE_ROOT]],
  [ENGINE_ROOT, [ENGINE_ROOT]],
  [LIFECYCLE_ROOT, [LIFECYCLE_ROOT]],
];
const folderOf = (file: string) => MAY_IMPORT.find(([root]) => file.startsWith(root));
const FEATURE_RE = /^src\/client\/features\/([^/]+)\//;
// The client layers features build on; only the composition root sits above features.
const BELOW_FEATURES_RE = /^src\/client\/(app|connection|layout)\//;
const COMPOSITION_ROOT = 'src/client/app/start-client.ts';

const isPage = (file: string) => layerOf(file) === 'client';

/** The import rules, in the order the SPEC lists them. */
export const IMPORT_RULES: ImportRule[] = [
  {
    id: 'client-node',
    appliesToTests: false,
    broken: ({ from, ref }) =>
      isPage(from) && isNodeBuiltin(ref.specifier)
        ? `imports the Node module '${ref.specifier}'`
        : null,
  },
  {
    id: 'client-outside',
    appliesToTests: false,
    broken: ({ from, ref, target }) =>
      isPage(from) && isRelative(ref.specifier) && !target.startsWith('src/client/')
        ? `imports ${target}; the page is built from src/client alone`
        : null,
  },
  {
    id: 'folder-outside',
    appliesToTests: false,
    broken: ({ from, ref, target }) => {
      const folder = folderOf(from);
      if (!folder || isNodeBuiltin(ref.specifier)) return null;
      const [root, allowed] = folder;
      if (isRelative(ref.specifier) && allowed.includes(folderOf(target)?.[0] ?? '')) return null;
      return `imports ${target}; ${root} imports only from ${allowed.join(' and ')}`;
    },
  },
  {
    id: 'deep-import',
    appliesToTests: false,
    broken: ({ from, ref, target }) =>
      isPage(from) &&
      !folderOf(from) &&
      isRelative(ref.specifier) &&
      (target.startsWith(TERMINAL_ROOT) || target.startsWith(ENGINE_ROOT)) &&
      !PUBLIC_ENTRIES.includes(target)
        ? `imports ${target}; app code imports it through ${PUBLIC_ENTRIES.join(' and ')} only`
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
      from.startsWith(TERMINAL_ROOT) && !FACADE_USERS.has(from) && FACADES.has(target)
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
