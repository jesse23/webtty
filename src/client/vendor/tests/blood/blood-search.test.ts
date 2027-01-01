import { describe, expect, test } from 'bun:test';
import { BloodContext } from '../../blood/blood-context';
import { BloodScreen } from '../../blood/blood-screen';
import { BloodSearch } from '../../blood/blood-search';
import { askBoth } from '../support/engine-pair';
import { bloodExports } from '../support/wasm';

const encoder = new TextEncoder();

/** A search on a real terminal. */
async function searchOn(text: string, rows = 3, lines = 100000) {
  const ctx = new BloodContext(await bloodExports(), 20, rows, lines);
  const search = new BloodSearch(ctx, new BloodScreen(ctx));
  const write = (more: string) => {
    ctx.callWith('vtw_write', encoder.encode(more));
    ctx.generation++;
  };
  write(text);
  return { search, write, finish: () => search.searchStep() };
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
  test('rests until the content changes', async () => {
    const { search, write } = await searchOn('hit\r\n'.repeat(5000));
    expect(search.searchStep()).toBe(false);
    search.setSearch('hit');
    expect(search.searchStep()).toBe(true);
    expect(search.searchState().total).toBe(5000);
    expect(search.searchStep()).toBe(false);
    write('hit');
    expect(search.searchStep()).toBe(true);
    expect(search.searchState().total).toBe(5001);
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
