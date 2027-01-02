// Two pages that go through the same steps at the same time, each with a server and a Chrome of
// its own (service, ADR 084).

import fs from 'node:fs';
import path from 'node:path';
import { startServer } from '../../native/webtty/tests/servers';
import { openChrome, PLAIN_HOST } from '../vt-compare/chrome';
import { fakeShells } from '../vt-compare/fake-shell';
import { pageDifferences } from '../vt-compare/page-differences';
import { type OpenPage, openPage, runSteps, type Step } from '../vt-compare/page-run';

/** Nothing that moves by itself, and a selection that stays. */
const CALM = { cursorStyleBlink: false, colorScheme: 'dark', copyOnSelect: false } as const;
const CONFIG = { ...CALM, allowedOrigins: [`http://${PLAIN_HOST}`] };

/** A list of steps, and the device pixels to a CSS pixel of the screen it runs on. */
export interface Round {
  steps: readonly Step[];
  scale: number;
  /** The name in the address of the page; 127.0.0.1 by default. */
  host?: string;
}

/** A step after which the pages are not the same. */
export interface Difference {
  step: string;
  scale: number;
  /** What differs, in words. */
  found: string[];
  /** The page before and the page now, as PNGs in base64. */
  pictures: [before: string, now: string];
}

interface Side {
  open: OpenPage;
  close(): Promise<void>;
}

/** Opens the page that is built in `dist`. */
async function openSide(
  dist: string,
  folder: string,
  { scale, host }: Round,
  show: boolean,
): Promise<Side> {
  fs.mkdirSync(folder, { recursive: true });
  const closers: (() => unknown)[] = [];
  const close = async () => {
    for (const closer of closers.reverse()) await closer();
  };
  try {
    const shells = await fakeShells(folder);
    closers.push(shells.close);
    const config = JSON.stringify({ ...CONFIG, shell: shells.command });
    const server = await startServer('native', config, { WEBTTY_DIST: dist });
    closers.push(server.stop);
    const chrome = await openChrome(path.join(folder, 'chrome'), show, scale);
    closers.push(chrome.close);
    return { open: await openPage(chrome.cdp, server.base, shells, scale, host), close };
  } catch (error) {
    await close();
    throw error;
  }
}

/** Runs a round on the page `before` and the page `now`, and returns the steps that differ. */
export async function comparePair(
  round: Round,
  dists: readonly [before: string, now: string],
  folder: string,
  show: boolean,
): Promise<Difference[]> {
  const { steps, scale } = round;
  const opened = await Promise.allSettled(
    dists.map((dist, i) => openSide(dist, path.join(folder, `${i}`), round, show)),
  );
  const sides = opened.flatMap((side) => (side.status === 'fulfilled' ? [side.value] : []));
  try {
    for (const side of opened) if (side.status === 'rejected') throw side.reason;
    const [before, now] = await Promise.all(sides.map(({ open }) => runSteps(open, steps)));
    // A step that works on neither page is wrong itself
    const wrong = steps.flatMap(([step], i) =>
      before[i].failed && now[i].failed ? [`"${step}": ${now[i].failed}`] : [],
    );
    if (wrong.length) throw new Error(wrong.join('\n'));
    const differences: Difference[] = [];
    for (const [i, [step]] of steps.entries()) {
      const found = await pageDifferences(sides[0].open.cdp, before[i], now[i], 0);
      const pictures: Difference['pictures'] = [before[i].picture, now[i].picture];
      if (found.length) differences.push({ step, scale, found, pictures });
    }
    return differences;
  } finally {
    await Promise.all(sides.map((side) => side.close()));
  }
}
