import { describe, expect, test } from 'bun:test';
import { checkImports, IMPORT_RULES } from './import-rules';
import type { SourceFile } from './source-file';

const file = (path: string, ...lines: string[]): SourceFile => ({
  path,
  text: `${lines.join('\n')}\n`,
});

// Files the fixtures import, so relative specifiers resolve as they do in the tree.
const TREE = [
  file('scripts/build.ts'),
  file('src/client/ack.ts'),
  file('src/client/vendor/terminal/index.ts'),
  file('src/client/vendor/terminal/glide.ts'),
  file('src/client/vendor/terminal/terminal.ts'),
  file('src/client/vendor/terminal/renderer.ts'),
  file('src/client/vendor/engine/engine-types.ts'),
  file('src/client/vendor/blood/blood.ts'),
  file('src/client/vendor/blood/blood-context.ts'),
  file('src/client/vendor/terminal/core/terminal-context.ts'),
  file('src/client/features/find/find-bar.ts'),
  file('src/helpers.test.ts'),
];

function rulesBroken(path: string, line: string): string[] {
  return checkImports([...TREE, file(path, line)])
    .filter((violation) => violation.file === path)
    .map((violation) => violation.rule);
}

describe('checkImports', () => {
  const cases: [string, string, string, string[]][] = [
    ['node in the client', 'src/client/a.ts', "import fs from 'node:fs';", ['client-node']],
    [
      'bare node built-in in the vendor',
      'src/client/vendor/terminal/a.ts',
      "const fs = await import('fs/promises');",
      ['client-node'],
    ],
    [
      'client imports a script',
      'src/client/a.ts',
      "import { x } from '../../scripts/build';",
      ['client-outside'],
    ],
    [
      'client imports a type from outside',
      'src/client/a.ts',
      "import type { X } from '../shared';",
      ['client-outside'],
    ],
    [
      'vendor imports app code',
      'src/client/vendor/terminal/a.ts',
      "import { OutputAck } from '../../ack';",
      ['vendor-outside'],
    ],
    [
      'vendor imports a package',
      'src/client/vendor/terminal/a.ts',
      "import x from 'left-pad';",
      ['vendor-outside'],
    ],
    [
      'vendor imports itself',
      'src/client/vendor/terminal/a.ts',
      "import { Glide } from './glide';",
      [],
    ],
    [
      'the terminal imports the interface to the engine',
      'src/client/vendor/terminal/core/a.ts',
      "import type { T } from '../../engine/engine-types';",
      [],
    ],
    [
      'the terminal imports the engine',
      'src/client/vendor/terminal/a.ts',
      "import { Blood } from '../blood/blood';",
      ['vendor-outside'],
    ],
    [
      'the engine imports the interface',
      'src/client/vendor/blood/a.ts',
      "import type { T } from '../engine/engine-types';",
      [],
    ],
    [
      'the engine imports the terminal',
      'src/client/vendor/blood/a.ts',
      "import { Glide } from '../terminal/glide';",
      ['vendor-outside'],
    ],
    [
      'the interface imports the engine',
      'src/client/vendor/engine/a.ts',
      "import type { T } from '../blood/blood';",
      ['vendor-outside'],
    ],
    [
      'the interface imports the terminal',
      'src/client/vendor/engine/a.ts',
      "import { Glide } from '../terminal/glide';",
      ['vendor-outside'],
    ],
    [
      'deep import of the interface',
      'src/client/a.ts',
      "import type { T } from './vendor/engine/engine-types';",
      ['vendor-deep'],
    ],
    ['engine entry', 'src/client/a.ts', "import { Blood } from './vendor/blood/blood';", []],
    [
      'deep import of the engine',
      'src/client/a.ts',
      "import { BloodContext } from './vendor/blood/blood-context';",
      ['vendor-deep'],
    ],
    [
      'deep vendor import',
      'src/client/a.ts',
      "import { Glide } from './vendor/terminal/glide';",
      ['vendor-deep'],
    ],
    [
      'deep vendor type import',
      'src/client/a.ts',
      "import type { Glide } from './vendor/terminal/glide';",
      ['vendor-deep'],
    ],
    ['barrel import', 'src/client/a.ts', "import { Terminal } from './vendor/terminal';", []],
    [
      'feature imports a feature',
      'src/client/features/scroll/a.ts',
      "import { FindBar } from '../find/find-bar';",
      ['feature-feature'],
    ],
    [
      'feature imports its own folder',
      'src/client/features/find/a.ts',
      "import { FindBar } from './find-bar';",
      [],
    ],
    [
      'app module imports a feature',
      'src/client/app/platform.ts',
      "import { FindBar } from '../features/find/find-bar';",
      ['below-feature'],
    ],
    [
      'connection module imports a feature',
      'src/client/connection/a.ts',
      "import type { FindBar } from '../features/find/find-bar';",
      ['below-feature'],
    ],
    [
      'the composition root imports a feature',
      'src/client/app/start-client.ts',
      "import { FindBar } from '../features/find/find-bar';",
      [],
    ],
    [
      'split part imports a facade',
      'src/client/vendor/terminal/core/a.ts',
      "import { Terminal } from '../terminal';",
      ['facade-import'],
    ],
    [
      'split part imports a facade type',
      'src/client/vendor/terminal/core/a.ts',
      "import type { Terminal } from '../terminal';",
      ['facade-import'],
    ],
    [
      'render part imports the renderer facade type',
      'src/client/vendor/terminal/render/a.ts',
      "import type { CanvasRenderer } from '../renderer';",
      ['facade-import'],
    ],
    [
      'a facade imports another facade',
      'src/client/vendor/terminal/a.ts',
      "import { CanvasRenderer } from './renderer';",
      [],
    ],
    [
      'split part imports the context',
      'src/client/vendor/terminal/core/a.ts',
      "import type { TerminalContext } from './terminal-context';",
      [],
    ],
    ['source imports a test', 'src/a.ts', "import { h } from './helpers.test';", ['test-import']],
    [
      'test imports a test',
      'src/a.test.ts',
      "import { h } from './helpers.test';",
      ['test-import'],
    ],
    [
      'client test imports a script',
      'src/client/a.test.ts',
      "import { x } from '../../scripts/build';",
      [],
    ],
    [
      'vendor test deep-imports',
      'src/client/vendor/tests/a.test.ts',
      "import { Glide } from '../terminal/glide';",
      [],
    ],
    [
      'client test-support uses node',
      'src/client/test-support/a.ts',
      "import fs from 'node:fs';",
      [],
    ],
    [
      'vendor test support uses node',
      'src/client/vendor/tests/support/wasm.ts',
      "import fs from 'node:fs';",
      [],
    ],
    ['a script uses node', 'scripts/a.ts', "import fs from 'node:fs';", []],
  ];
  for (const [name, path, line, expected] of cases) {
    test(name, () => expect(rulesBroken(path, line)).toEqual(expected));
  }

  test('keys a violation by rule, file and target, and says where it is', () => {
    const [violation] = checkImports([
      ...TREE,
      file('src/client/a.ts', '', "import { x } from '../../scripts/build';"),
    ]);
    expect(violation.key).toBe('client-outside src/client/a.ts -> scripts/build.ts');
    expect(violation.message).toStartWith('src/client/a.ts:2 imports scripts/build.ts');
  });

  test('every rule has a distinct id', () => {
    const ids = IMPORT_RULES.map((rule) => rule.id);
    expect(new Set(ids).size).toBe(ids.length);
  });
});
