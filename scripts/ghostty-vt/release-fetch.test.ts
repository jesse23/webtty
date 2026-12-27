import { afterEach, describe, expect, spyOn, test } from 'bun:test';
import fs from 'node:fs';
import path from 'node:path';
import { VENDOR_DIR } from '../update-ghostty-vt';
import { sha256 } from './minisign';
import { fetchRelease, type ReleaseFetchDeps, releaseFetchDeps } from './release-fetch';
import { GHOSTTY_MINISIGN_PUBKEY, type Sidecar, WASM_FILE } from './sidecar';
import { type FakeRelease, fakeReleaseFetch, releaseFolder } from './test-support/fake-release';
import { createMinisignSigner } from './test-support/minisign-signer';
import { tinyWasm } from './test-support/tiny-wasm';

// The committed pin, served back by the fake: fetching it must rebuild its sidecar exactly.
const SIDECAR_TEXT = fs.readFileSync(path.join(VENDOR_DIR, `${WASM_FILE}.json`), 'utf8');
const SIDECAR = JSON.parse(SIDECAR_TEXT) as Sidecar;
const WASM = new Uint8Array(fs.readFileSync(path.join(VENDOR_DIR, WASM_FILE)));
const MINISIG = fs.readFileSync(path.join(VENDOR_DIR, `${WASM_FILE}.minisig`), 'utf8');
const LICENSE = fs.readFileSync(path.join(VENDOR_DIR, 'LICENSE'), 'utf8');
const { version: VERSION, commit: COMMIT, signedFile: FILE } = SIDECAR;
const FOLDER = releaseFolder(VERSION);

const release = (overrides: Partial<FakeRelease> = {}): FakeRelease => ({
  version: VERSION,
  commit: COMMIT,
  wasm: WASM,
  minisig: MINISIG,
  sums: `beef  other.wasm\n${SIDECAR.sha256}  ${FILE}\n`,
  license: LICENSE,
  commitDate: SIDECAR.commitDate,
  ...overrides,
});

function depsFor(served: FakeRelease, overrides: Partial<ReleaseFetchDeps> = {}) {
  const fake = fakeReleaseFetch(served);
  const deps = releaseFetchDeps({
    fetch: fake.fetch,
    token: undefined,
    now: () => new Date(SIDECAR.verifiedAt),
    ...overrides,
  });
  return { deps, requests: fake.requests };
}

/** A release of `wasm` signed by a test key as `name`, and the deps that trust that key. */
function signedBy(wasm: Uint8Array<ArrayBuffer>, name: string, version = VERSION) {
  const signer = createMinisignSigner();
  const sums = `${sha256(wasm)}  ghostty-vt-${version}-small.wasm\n`;
  const minisig = signer.sign(wasm, `file:${name}`);
  return depsFor(release({ version, wasm, sums, minisig }), { publicKey: signer.publicKey }).deps;
}

describe('fetchRelease', () => {
  test('rebuilds the committed sidecar from the same release', async () => {
    const { deps } = depsFor(release());
    const pin = await fetchRelease(VERSION, deps);
    expect(`${JSON.stringify(pin.sidecar, null, 2)}\n`).toBe(SIDECAR_TEXT);
    expect(pin.bytes).toEqual(WASM);
    expect(pin.minisig).toBe(MINISIG);
    expect(new TextDecoder().decode(pin.license)).toBe(LICENSE);
  });

  test('gets the release files, then the tag commit and its licence', async () => {
    const { deps, requests } = depsFor(release());
    await fetchRelease(VERSION, deps);
    expect(requests.map((r) => r.url)).toEqual([
      `${FOLDER}${FILE}`,
      `${FOLDER}${FILE}.minisig`,
      `${FOLDER}SHA256SUMS`,
      `https://api.github.com/repos/ghostty-org/ghostty/commits/vt-${VERSION}`,
      `https://raw.githubusercontent.com/ghostty-org/ghostty/${COMMIT}/LICENSE`,
    ]);
    expect(requests[3]?.init).toEqual({ headers: { accept: 'application/vnd.github+json' } });
  });

  test('sends the GitHub token to the API only', async () => {
    const { deps, requests } = depsFor(release(), { token: 'secret' });
    await fetchRelease(VERSION, deps);
    const withToken = requests.filter((r) => JSON.stringify(r.init).includes('secret'));
    expect(withToken).toEqual([requests[3] as (typeof requests)[number]]);
  });

  test.each<[string, string, Partial<FakeRelease>, string]>([
    ['a tag name', 'vt-1.1.0', {}, '--version needs a release, as in 1.1.0'],
    ['a prerelease', '1.2.0-rc1', {}, '--version needs a release, as in 1.1.0'],
    ['a sum that differs', VERSION, { sums: `beef  ${FILE}\n` }, 'SHA256SUMS has no'],
    [
      'a sum of another file',
      VERSION,
      { sums: `${SIDECAR.sha256}  x${FILE}\n` },
      'SHA256SUMS has no',
    ],
    [
      'a failed download',
      VERSION,
      { failing: { [`${FOLDER}${FILE}`]: 404 } },
      `GET ${FOLDER}${FILE}: 404`,
    ],
    [
      'a failed API call',
      VERSION,
      {
        failing: {
          [`https://api.github.com/repos/ghostty-org/ghostty/commits/vt-${VERSION}`]: 403,
        },
      },
      `GitHub API commits/vt-${VERSION}: 403`,
    ],
    [
      'a signature by another key',
      VERSION,
      { minisig: createMinisignSigner().sign(WASM, `file:${FILE}`) },
      'minisign: signed by key',
    ],
  ])('rejects %s', async (_name, version, overrides, message) => {
    const { deps } = depsFor(release(overrides));
    await expect(fetchRelease(version, deps)).rejects.toThrow(message);
  });

  test('rejects another release under this name: by its signed name, and by its build', async () => {
    const old = signedBy(WASM, FILE, '9.9.9');
    await expect(fetchRelease('9.9.9', old)).rejects.toThrow(
      `signature is for ${FILE}, not ghostty-vt-9.9.9-small.wasm`,
    );
    const renamed = signedBy(WASM, 'ghostty-vt-9.9.9-small.wasm', '9.9.9');
    await expect(fetchRelease('9.9.9', renamed)).rejects.toThrow(`reports version ${VERSION}`);
  });

  test('rejects a build that is not ReleaseSmall', async () => {
    await expect(fetchRelease(VERSION, signedBy(tinyWasm(0), FILE))).rejects.toThrow(
      `${FILE} is Debug, not ReleaseSmall`,
    );
  });
});

describe('releaseFetchDeps', () => {
  const saved = { GITHUB_TOKEN: process.env.GITHUB_TOKEN, GH_TOKEN: process.env.GH_TOKEN };
  afterEach(() => {
    for (const [name, value] of Object.entries(saved)) {
      if (value === undefined) delete process.env[name];
      else process.env[name] = value;
    }
  });

  test("defaults to the network, Ghostty's key and the current time", () => {
    const deps = releaseFetchDeps();
    expect(deps.publicKey).toBe(GHOSTTY_MINISIGN_PUBKEY);
    expect(typeof deps.fetch).toBe('function');
    expect(Math.abs(deps.now().getTime() - Date.now())).toBeLessThan(5000);
  });

  test('takes the token from GITHUB_TOKEN, then GH_TOKEN', () => {
    delete process.env.GITHUB_TOKEN;
    process.env.GH_TOKEN = 'gh';
    expect(releaseFetchDeps().token).toBe('gh');
    process.env.GITHUB_TOKEN = 'github';
    expect(releaseFetchDeps().token).toBe('github');
  });

  test('the default fetch is the global fetch', async () => {
    const spy = spyOn(globalThis, 'fetch').mockResolvedValue(new Response('ok'));
    try {
      const res = await releaseFetchDeps().fetch('https://example.test/', { redirect: 'follow' });
      expect(await res.text()).toBe('ok');
      expect(spy).toHaveBeenCalledWith('https://example.test/', { redirect: 'follow' });
    } finally {
      spy.mockRestore();
    }
  });
});
