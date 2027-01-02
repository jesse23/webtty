// Goes through a list of steps on one page and keeps what the page is after each (service,
// ADR 079, ADR 084).

import { type Cdp, sleep } from '../scroll-bench/cdp';
import { createSession } from '../scroll-bench/session-api';
import type { FakeShell, FakeShells } from './fake-shell';
import { type Page, pageOn } from './page-input';

/** One thing done to a page. */
export type Step = readonly [name: string, run: (page: Page) => unknown];

/** The page after a step. */
export interface Seen {
  /** A PNG, in base64. */
  picture: string;
  title: string;
  /** What the shell got: the bytes typed, and the last new size. */
  sent: string[];
  /** Why the step could not be done. */
  failed?: string;
}

/** A page that is open, with the shell it is connected to. */
export interface OpenPage {
  cdp: Cdp;
  shell: FakeShell;
  page: Page;
}

/** How long a page may take to show or send anything after a step. */
const PATIENCE_MS = 5000;
const SIZE = { width: 900, height: 600 };

/**
 * Opens a new session of the server at `base`, at `scale` device pixels to a CSS pixel. `host` is
 * the name that the address of the page has instead of 127.0.0.1.
 */
export async function openPage(
  cdp: Cdp,
  base: string,
  shells: FakeShells,
  scale = 1,
  host = '127.0.0.1',
): Promise<OpenPage> {
  const before = shells.started.length;
  const session = await createSession(base, 'compared');
  await cdp.send('Emulation.setDeviceMetricsOverride', {
    ...SIZE,
    deviceScaleFactor: scale,
    mobile: false,
  });
  await cdp.navigate(session.url.replace('127.0.0.1', host));
  for (let i = 0; i < 200 && shells.started.length === before; i++) await sleep(50);
  const shell = shells.started[before];
  if (!shell) throw new Error(`the page of ${base} started no shell`);
  return { cdp, shell, page: await pageOn(cdp, shell, scale) };
}

/** Runs the steps one after the other and returns the page after each of them. */
export async function runSteps(open: OpenPage, steps: readonly Step[]): Promise<Seen[]> {
  const all: Seen[] = [];
  let last = await atRest(open);
  for (const [, run] of steps) {
    let failed: string | undefined;
    try {
      await run(open.page);
    } catch (error) {
      failed = String(error);
    }
    const seen = await atRest(open, last);
    const changed = seen.picture !== last.picture || seen.title !== last.title || seen.sent.length;
    if (!changed) failed ??= 'nothing changes, and nothing is sent';
    all.push({ ...seen, failed });
    last = { ...seen, picture: (await open.page.scrollbarGone()) ?? seen.picture };
  }
  return all;
}

/** The page once it stays the same, and differs from `last` or has sent something. */
async function atRest({ cdp, shell }: OpenPage, last?: Seen): Promise<Seen> {
  const start = performance.now();
  let before = '';
  for (;;) {
    await sleep(80);
    const picture = await cdp.screenshot();
    const title = await cdp.eval<string>('document.title');
    const now = JSON.stringify([shell.received, title, picture]);
    const waited = performance.now() - start;
    const changed = shell.received || picture !== last?.picture || title !== last?.title;
    if ((now === before && changed) || waited > PATIENCE_MS) {
      return { picture, title, sent: shell.take() };
    }
    before = now;
  }
}
