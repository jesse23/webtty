import { describe, expect, test } from 'bun:test';
import { checkSizes, limitFor, SOURCE_LIMIT, TEST_LIMIT } from './size-limits';

const lines = (count: number) => 'x\n'.repeat(count);

describe('limitFor', () => {
  const cases: [string, number][] = [
    ['src/client/output-ack.ts', SOURCE_LIMIT],
    ['src/client/index.ts', 20],
    ['src/client/app/start-client.ts', SOURCE_LIMIT],
    ['scripts/build.ts', SOURCE_LIMIT],
    ['src/client/test-support/fake-socket.ts', SOURCE_LIMIT],
    ['src/client/output-ack.test.ts', TEST_LIMIT],
    ['src/client/terminal/terminal.test.ts', TEST_LIMIT],
    ['src/client/terminal/glide.ts', SOURCE_LIMIT],
    ['src/client/terminal/terminal.ts', 600],
    ['src/client/engine/engine-types.ts', 400],
    ['src/client/engine/blood/blood.ts', SOURCE_LIMIT],
    ['src/client/terminal/render/renderer.ts', 400],
    ['src/client/terminal/render/cell-painter.ts', 310],
    ['src/client/engine/blood/blood-terminal.ts', 310],
  ];
  for (const [file, max] of cases) {
    test(`${file} → ${max}`, () => expect(limitFor(file).max).toBe(max));
  }
});

describe('checkSizes', () => {
  test('a file at its limit passes; one line more fails with its count', () => {
    const violations = checkSizes([
      { path: 'src/client/at-limit.ts', text: lines(SOURCE_LIMIT) },
      { path: 'src/client/over-limit.ts', text: lines(SOURCE_LIMIT + 1) },
    ]);
    expect(violations).toEqual([
      {
        rule: 'size',
        file: 'src/client/over-limit.ts',
        key: 'size src/client/over-limit.ts',
        message: 'src/client/over-limit.ts has 301 lines, over its limit of 300 (source)',
        lines: 301,
      },
    ]);
  });

  test('a test file may reach the test limit', () => {
    expect(checkSizes([{ path: 'src/a.test.ts', text: lines(TEST_LIMIT) }])).toEqual([]);
    expect(checkSizes([{ path: 'src/a.test.ts', text: lines(TEST_LIMIT + 1) }])).toHaveLength(1);
  });
});
