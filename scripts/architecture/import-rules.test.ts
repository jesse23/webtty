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
  file('src/client/terminal/index.ts'),
  file('src/client/terminal/glide.ts'),
  file('src/client/terminal/terminal.ts'),
  file('src/client/terminal/terminal-context.ts'),
  file('src/client/terminal/render/renderer.ts'),
  file('src/client/engine/engine-types.ts'),
  file('src/client/engine/blood/blood.ts'),
  file('src/client/engine/blood/blood-context.ts'),
  file('src/client/lifecycle/disposable-store.ts'),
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
      'bare node built-in in the terminal',
      'src/client/terminal/a.ts',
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
      'the terminal imports app code',
      'src/client/terminal/a.ts',
      "import { OutputAck } from '../ack';",
      ['folder-outside'],
    ],
    [
      'the terminal imports a package',
      'src/client/terminal/a.ts',
      "import x from 'left-pad';",
      ['folder-outside'],
    ],
    [
      'the terminal imports itself',
      'src/client/terminal/a.ts',
      "import { Glide } from './glide';",
      [],
    ],
    [
      'the terminal imports the interface to the engine',
      'src/client/terminal/render/a.ts',
      "import type { T } from '../../engine/engine-types';",
      [],
    ],
    [
      'the terminal imports the engine',
      'src/client/terminal/a.ts',
      "import { Blood } from '../engine/blood/blood';",
      ['folder-outside'],
    ],
    [
      'the terminal imports a helper of every part',
      'src/client/terminal/a.ts',
      "import { listen } from '../lifecycle/disposable-store';",
      [],
    ],
    [
      'such a helper imports the terminal',
      'src/client/lifecycle/a.ts',
      "import { Glide } from '../terminal/glide';",
      ['folder-outside'],
    ],
    [
      'the app imports such a helper',
      'src/client/a.ts',
      "import { listen } from './lifecycle/disposable-store';",
      [],
    ],
    [
      'the engine imports the interface',
      'src/client/engine/blood/a.ts',
      "import type { T } from '../engine-types';",
      [],
    ],
    [
      'the engine imports the terminal',
      'src/client/engine/blood/a.ts',
      "import { Glide } from '../../terminal/glide';",
      ['folder-outside'],
    ],
    [
      'the interface imports the engine',
      'src/client/engine/a.ts',
      "import type { T } from './blood/blood';",
      ['folder-outside'],
    ],
    [
      'the interface imports the terminal',
      'src/client/engine/a.ts',
      "import { Glide } from '../terminal/glide';",
      ['folder-outside'],
    ],
    [
      'deep import of the interface',
      'src/client/a.ts',
      "import type { T } from './engine/engine-types';",
      ['deep-import'],
    ],
    ['engine entry', 'src/client/a.ts', "import { Blood } from './engine/blood/blood';", []],
    [
      'deep import of the engine',
      'src/client/a.ts',
      "import { BloodContext } from './engine/blood/blood-context';",
      ['deep-import'],
    ],
    [
      'deep import of the terminal',
      'src/client/a.ts',
      "import { Glide } from './terminal/glide';",
      ['deep-import'],
    ],
    [
      'deep type import of the terminal',
      'src/client/a.ts',
      "import type { Glide } from './terminal/glide';",
      ['deep-import'],
    ],
    ['barrel import', 'src/client/a.ts', "import { Terminal } from './terminal';", []],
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
      'part imports a facade',
      'src/client/terminal/a.ts',
      "import { Terminal } from './terminal';",
      ['facade-import'],
    ],
    [
      'part imports a facade type',
      'src/client/terminal/input/a.ts',
      "import type { Terminal } from '../terminal';",
      ['facade-import'],
    ],
    [
      'render part imports the renderer facade type',
      'src/client/terminal/render/a.ts',
      "import type { CanvasRenderer } from './renderer';",
      ['facade-import'],
    ],
    [
      'the terminal makes the other facades',
      'src/client/terminal/terminal.ts',
      "import { CanvasRenderer } from './render/renderer';",
      [],
    ],
    [
      'part imports the context',
      'src/client/terminal/render/a.ts',
      "import type { TerminalContext } from '../terminal-context';",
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
      'client test deep-imports',
      'src/client/app/a.test.ts',
      "import { Glide } from '../terminal/glide';",
      [],
    ],
    [
      'client test-support uses node',
      'src/client/test-support/a.ts',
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
