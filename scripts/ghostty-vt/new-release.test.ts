import { describe, expect, test } from 'bun:test';
import {
  compareVersions,
  type NewReleaseDeps,
  newerRelease,
  reportRelease,
  stableVersions,
} from './new-release';

const REFS = 'https://api.github.com/repos/ghostty-org/ghostty/git/matching-refs/tags/vt-';
const ISSUES = 'https://api.github.com/repos/me/repo/issues';
const LIST = `${ISSUES}?state=all&per_page=100&creator=github-actions%5Bbot%5D`;
const wasm = (v: string) =>
  `https://release.files.ghostty.org/libghostty-vt/${v}/ghostty-vt-${v}-small.wasm`;

/** Deps on a fake `fetch` with these `METHOD url` answers; anything else is a 404. */
function fake(routes: Record<string, () => Response>, overrides: Partial<NewReleaseDeps> = {}) {
  const requests: { key: string; init?: RequestInit }[] = [];
  const deps: NewReleaseDeps = {
    pinned: '1.1.0',
    fetch: async (url, init) => {
      const key = `${init?.method ?? 'GET'} ${url}`;
      requests.push({ key, init });
      return routes[key]?.() ?? new Response('', { status: 404 });
    },
    ...overrides,
  };
  return { deps, requests };
}

const tags = (...names: string[]) => ({
  [`GET ${REFS}`]: () => Response.json(names.map((name) => ({ ref: `refs/tags/${name}` }))),
});
const ok = () => new Response('');

describe('stableVersions', () => {
  test('orders by number, newest first, and leaves out anything but vt-X.Y.Z', () => {
    const refs = ['vt-1.9.0', 'vt-1.10.0', 'vt-2.0.0-rc1', 'vt-1.10.2', 'vt-next', 'v3.0.0'];
    expect(stableVersions(refs.map((r) => `refs/tags/${r}`))).toEqual([
      '1.10.2',
      '1.10.0',
      '1.9.0',
    ]);
  });

  test('compareVersions compares each part', () => {
    expect(compareVersions('1.2.3', '1.2.3')).toBe(0);
    expect(compareVersions('2.0.0', '1.9.9')).toBeGreaterThan(0);
    expect(compareVersions('1.2.9', '1.10.0')).toBeLessThan(0);
  });
});

describe('newerRelease', () => {
  test('is null when the pin is the newest', async () => {
    const { deps, requests } = fake(tags('vt-1.0.0', 'vt-1.1.0'));
    expect(await newerRelease(deps)).toBeNull();
    expect(requests).toHaveLength(1);
  });

  test('finds the newest one with files', async () => {
    const { deps, requests } = fake({
      ...tags('vt-1.1.0', 'vt-1.1.1', 'vt-1.2.0', 'vt-1.3.0'),
      [`HEAD ${wasm('1.2.0')}`]: ok,
      [`HEAD ${wasm('1.1.1')}`]: ok,
    });
    expect(await newerRelease(deps)).toBe('1.2.0');
    expect(requests.map((r) => r.key).slice(1)).toEqual([
      `HEAD ${wasm('1.3.0')}`,
      `HEAD ${wasm('1.2.0')}`,
    ]);
  });

  test('is null while the only newer tag has no files, also when the pin has no tag', async () => {
    expect(await newerRelease(fake(tags('vt-1.2.0')).deps)).toBeNull();
  });

  test('fails rather than say there is nothing new', async () => {
    await expect(newerRelease(fake({}).deps)).rejects.toThrow('tags/vt-: 404');
    await expect(newerRelease(fake(tags('vt-next')).deps)).rejects.toThrow('no vt-X.Y.Z tags');
    const down = { [`HEAD ${wasm('1.2.0')}`]: () => new Response('', { status: 503 }) };
    await expect(newerRelease(fake({ ...tags('vt-1.2.0'), ...down }).deps)).rejects.toThrow(
      `HEAD ${wasm('1.2.0')}: 503`,
    );
  });
});

describe('reportRelease', () => {
  test('opens an issue, with the token', async () => {
    const { deps, requests } = fake(
      {
        [`GET ${LIST}`]: () =>
          Response.json([{ title: 'Upgrade libghostty-vt to 1.1.5', html_url: 'old' }]),
        [`POST ${ISSUES}`]: () => Response.json({ html_url: 'new' }, { status: 201 }),
      },
      { token: 'secret' },
    );
    const issue = await reportRelease('1.2.0', { ...deps, repository: 'me/repo' });
    expect(issue).toEqual({ url: 'new', created: true });
    const post = requests[1]?.init;
    expect(post?.headers).toMatchObject({ authorization: 'Bearer secret' });
    const { title, body } = JSON.parse(String(post?.body));
    expect(title).toBe('Upgrade libghostty-vt to 1.2.0');
    expect(body).toContain('/compare/vt-1.1.0...vt-1.2.0');
    expect(body).toContain('update-ghostty-vt.ts --version 1.2.0');
  });

  test('opens no second one, also when the first was closed', async () => {
    const { deps, requests } = fake({
      [`GET ${LIST}`]: () =>
        Response.json([{ title: 'Upgrade libghostty-vt to 1.2.0', html_url: 'there' }]),
    });
    const issue = await reportRelease('1.2.0', { ...deps, repository: 'me/repo' });
    expect(issue).toEqual({ url: 'there', created: false });
    expect(requests).toHaveLength(1);
  });
});
