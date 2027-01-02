import { afterEach, describe, expect, test } from 'bun:test';
import { type FakeContext, fakeContext } from '../test-support/fake-context';
import { rasterRenderer, writtenTerminal } from '../vendor/tests/support/renderer-harness';
import { installRepaintOnVisible } from './repaint-on-visible';

let fake: FakeContext;
afterEach(() => fake.dom.close());

describe('installRepaintOnVisible', () => {
  test('a tab made visible again repaints every row at the current viewport', () => {
    fake = fakeContext();
    fake.term.attachRenderer();
    fake.term.viewportY = 3;
    installRepaintOnVisible(fake.ctx);
    fake.setVisibility('hidden');
    expect(fake.term.calls).toEqual([]);
    fake.setVisibility('visible');
    expect(fake.term.calls).toEqual(['render:all@3']);
  });

  test('the rows from the scrollback are painted too', async () => {
    fake = fakeContext();
    const [screen, wasmTerm] = [rasterRenderer(1), await writtenTerminal()];
    screen.r.render(wasmTerm, true, 3, 0);
    const [shown, drawn] = [screen.shown(), screen.drawn.length];
    const term = { renderer: screen.r, wasmTerm, viewportY: 3 };
    installRepaintOnVisible({ ...fake.ctx, term } as unknown as typeof fake.ctx);
    fake.setVisibility('visible');
    expect(screen.drawn.length).toBeGreaterThan(drawn);
    expect(screen.shown()).toEqual(shown);
    wasmTerm.free();
  });

  test('before the terminal is open there is nothing to repaint', () => {
    fake = fakeContext();
    installRepaintOnVisible(fake.ctx);
    fake.setVisibility('visible');
    expect(fake.term.calls).toEqual([]);
  });

  test('dispose removes the listener; twice is a no-op', () => {
    fake = fakeContext();
    fake.term.attachRenderer();
    const feature = installRepaintOnVisible(fake.ctx);
    feature.dispose();
    feature.dispose();
    fake.setVisibility('visible');
    expect(fake.term.calls).toEqual([]);
  });
});
