import { describe, expect, test } from 'bun:test';
import { BloodContext } from '../../../ghostty-web/engine/blood/blood-context';
import { BloodScreen } from '../../../ghostty-web/engine/blood/blood-screen';
import { BloodSearch } from '../../../ghostty-web/engine/blood/blood-search';
import { askBoth } from '../../support/engine-pair';
import { bloodExports } from '../../support/wasm';

const encoder = new TextEncoder();

/** A search on a real terminal whose clock moves one millisecond at each look. */
async function searchOn(text: string, rows = 3, lines = 100000) {
  const ctx = new BloodContext(await bloodExports(), 20, rows, lines);
  let time = 0;
  const search = new BloodSearch(ctx, new BloodScreen(ctx), () => time++);
  const write = (more: string) => {
    ctx.callWith('vtw_write', encoder.encode(more));
    ctx.generation++;
  };
  write(text);
  return { search, write, finish: () => search.searchStep(1e9) };
}

describe('search as Ghostty does it', () => {
  test.each(['needle', 'NEEDLE', 'two words', '界', 'absent', 'e'])('for %s', async (needle) => {
    const text = `A Needle in text that wraps around two words\r\n世界 needle\r\n${'line e\r\n'.repeat(9)}`;
    const { blood, ghostty } = await askBoth((term) => {
      term.write(text);
      term.setSearch(needle);
      for (let i = 0; i < 100 && term.searchStep(20); i++);
      const selected = (['next', 'next', 'previous', 'previous'] as const).map((to) => {
        term.searchSelect(to);
        return term.searchSelectedMatch();
      });
      return { matches: [...term.searchMatches()], selected };
    });
    expect(blood).toEqual(ghostty);
  });
});

describe('BloodSearch', () => {
  test('works in steps of its budget and then rests until the content changes', async () => {
    const { search, write } = await searchOn('hit\r\n'.repeat(5000));
    expect(search.searchStep(1)).toBe(false);
    search.setSearch('hit');
    let steps = 0;
    while (search.searchStep(1)) steps++;
    expect(steps).toBeGreaterThan(2);
    expect(search.searchState().total).toBe(5000);
    expect(search.searchStep(1)).toBe(false);
    write('hit');
    expect(search.searchStep(1e9)).toBe(true);
    expect(search.searchState().total).toBe(5001);
  });

  test('a pass ends although output keeps coming in', async () => {
    const { search, write } = await searchOn('hit\r\n'.repeat(5000));
    search.setSearch('hit');
    for (let i = 0; i < 20; i++) {
      search.searchStep(1);
      write('x\r\n');
    }
    expect(search.searchState().total).toBe(5000);
  });

  test('the selected match stays selected when rows leave the scrollback', async () => {
    const { search, write, finish } = await searchOn(
      `${'x\r\n'.repeat(150)}target one\r\n${'x\r\n'.repeat(40)}target two`,
      3,
      200,
    );
    search.setSearch('target');
    finish();
    search.searchSelect('next');
    search.searchSelect('next');
    const before = search.searchSelectedMatch();
    write(`\r\n${'target\r\n'.repeat(300 - 200)}`);
    write('y\r\n'.repeat(90));
    finish();
    const after = search.searchSelectedMatch();
    expect(before?.start.col).toBe(0);
    expect(after).not.toBeNull();
    expect(search.searchState().selected).toBeLessThan(search.searchState().total);
  });

  test('a new needle forgets the old matches, the same one keeps them', async () => {
    const { search, finish } = await searchOn('aa bb');
    search.setSearch('aa');
    finish();
    search.searchSelect('next');
    search.setSearch('aa');
    expect(search.searchState()).toEqual({ total: 1, selected: 0 });
    search.setSearch('bb');
    expect(search.searchState()).toEqual({ total: 0, selected: null });
    expect(search.searchSelect('next')).toBe(false);
  });
});
