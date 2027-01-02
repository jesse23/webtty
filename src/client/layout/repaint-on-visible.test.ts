import { afterEach, describe, expect, test } from 'bun:test';
import { type FakeContext, fakeContext } from '../test-support/fake-context';
import { installRepaintOnVisible } from './repaint-on-visible';

let fake: FakeContext;
afterEach(() => fake.dom.close());

describe('installRepaintOnVisible', () => {
  test('a tab made visible again is repainted', () => {
    fake = fakeContext();
    installRepaintOnVisible(fake.ctx);
    fake.setVisibility('hidden');
    expect(fake.term.calls).toEqual([]);
    fake.setVisibility('visible');
    expect(fake.term.calls).toEqual(['repaint']);
  });

  test('dispose removes the listener; twice is a no-op', () => {
    fake = fakeContext();
    const feature = installRepaintOnVisible(fake.ctx);
    feature.dispose();
    feature.dispose();
    fake.setVisibility('visible');
    expect(fake.term.calls).toEqual([]);
  });
});
