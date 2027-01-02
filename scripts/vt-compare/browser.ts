// The same steps in this webtty and in webtty 2, in Chrome with a profile of its own
// (service, ADR 079, ADR 081). This one is the native program (ADR 080) with the page of a new build.
// A fake shell takes the place of a real one, so that both pages get the same bytes and what
// they send can be compared.

import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { DIST, NATIVE, type Running, startServer } from '../../native/webtty/tests/servers';
import type { Cdp } from '../scroll-bench/cdp';
import { STEPS } from './browser-steps';
import { type Chrome, openChrome } from './chrome';
import { type FakeShells, fakeShells } from './fake-shell';
import { pageDifferences } from './page-differences';
import { openPage, runSteps, type Seen } from './page-run';

/**
 * Both engines are drawn by the same code, so the same cells give the same pixels. A channel
 * may be a little off, as the graphics card rounds; not one pixel more, since a dot has few.
 */
const CHANNEL_TOLERANCE = 8;
/** Nothing that moves by itself, and a selection that stays. */
const CALM = { cursorStyleBlink: false, colorScheme: 'dark', copyOnSelect: false } as const;
const OUT = path.join(os.tmpdir(), 'webtty-vt-compare');

type Engine = 'ghostty' | 'blood';

/** Runs all steps on both engines and prints what differs; true when nothing does. */
export async function comparePages(): Promise<boolean> {
  const build = Bun.spawnSync([process.execPath, 'run', 'build'], { stderr: 'pipe' });
  if (build.exitCode !== 0) throw new Error(`the build failed\n${build.stderr}`);
  if (!fs.existsSync(NATIVE)) {
    throw new Error(`no ${NATIVE}: \`bun run get:native\` or \`bun run build:native\` first`);
  }
  const folder = fs.mkdtempSync(path.join(os.tmpdir(), 'vt-compare-'));
  const shells = await fakeShells(folder);
  const config = JSON.stringify({ ...CALM, shell: shells.command });
  const servers: Partial<Record<Engine, Running>> = {};
  let chrome: Chrome | undefined;
  try {
    servers.ghostty = await startServer('node', config);
    servers.blood = await startServer('native', config, { WEBTTY_DIST: DIST.native });
    chrome = await openChrome(path.join(folder, 'chrome'), process.argv.includes('--show'));
    const ghostty = await seenOn('ghostty', chrome.cdp, servers.ghostty, shells);
    const blood = await seenOn('blood', chrome.cdp, servers.blood, shells);
    return await compareSeen(chrome.cdp, ghostty, blood);
  } finally {
    await chrome?.close();
    await Promise.all(Object.values(servers).map((server) => server.stop()));
    shells.close();
    fs.rmSync(folder, { recursive: true, force: true, maxRetries: 5, retryDelay: 200 });
  }
}

/** What the page of an engine is after each step. */
async function seenOn(
  engine: Engine,
  cdp: Cdp,
  server: Running,
  shells: FakeShells,
): Promise<Seen[]> {
  const open = await openPage(cdp, server.base, shells);
  const loaded = await cdp.eval<string>(
    `performance.getEntriesByType('resource').map((entry) => entry.name).join(' ')`,
  );
  if (loaded.includes('blood-vt.wasm') !== (engine === 'blood')) {
    throw new Error(`the page for ${engine} loaded ${loaded}`);
  }
  return runSteps(open, STEPS);
}

async function compareSeen(cdp: Cdp, ghostty: Seen[], blood: Seen[]): Promise<boolean> {
  let wrong = 0;
  fs.rmSync(OUT, { recursive: true, force: true });
  for (let i = 0; i < STEPS.length; i++) {
    const [a, b] = [ghostty[i], blood[i]];
    const found = await pageDifferences(cdp, a, b, CHANNEL_TOLERANCE);
    if (!found.length) continue;
    if (!wrong++) console.log(`\nDIFFERENT in the page; pictures in ${OUT}`);
    console.log(`  ${i + 1}. ${STEPS[i][0]}: ${found.join('; ')}`);
    fs.mkdirSync(OUT, { recursive: true });
    fs.writeFileSync(path.join(OUT, `${i + 1}-ghostty.png`), Buffer.from(a.picture, 'base64'));
    fs.writeFileSync(path.join(OUT, `${i + 1}-blood.png`), Buffer.from(b.picture, 'base64'));
  }
  const sent = ghostty.filter((seen) => seen.sent.length).length;
  console.log(
    `\nthe page in Chrome: ${STEPS.length - wrong} of ${STEPS.length} steps the same (something sent to the shell in ${sent})`,
  );
  return wrong === 0;
}
