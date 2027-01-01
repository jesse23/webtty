// The same steps in this page and in the one of webtty 2, in a Chrome window with a profile of its own
// (service, ADR 079, ADR 081). The servers run in this process, and a fake shell takes the place of a
// real one, so that both pages get the same bytes and what they send can be compared.

import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { writeWebtty2Page } from '../../src/client/vendor/tests/support/ghostty';
import { DEFAULT_CONFIG } from '../../src/config/defaults';
import { resolveServerPaths } from '../../src/server/server-paths';
import { FakePty } from '../../src/test-support/fake-pty';
import { startLiveServer } from '../../src/test-support/live-server';
import { type Cdp, connectCdp, sleep } from '../scroll-bench/cdp';
import { STEPS } from './browser-steps';
import { keepMouseOut, pageOn, settled } from './page-input';

/**
 * Both engines are drawn by the same code, so the same cells give the same pixels. A channel
 * may be a little off, as the graphics card rounds; not one pixel more, since a dot has few.
 */
const CHANNEL_TOLERANCE = 8;
const SIZE = [900, 600] as const;
/** Nothing that moves by itself, and a selection that stays. */
const CALM = { cursorStyleBlink: false, colorScheme: 'dark', copyOnSelect: false } as const;
const CHROME: Partial<Record<NodeJS.Platform, string>> = {
  darwin: '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome',
  linux: 'google-chrome',
};
const OUT = path.join(os.tmpdir(), 'webtty-vt-compare');

/** The page after a step. */
interface Seen {
  picture: string;
  title: string;
  sent: string[];
}

/** How many pixels of two pictures differ, and where the first one is; compared in the page. */
function pixels(cdp: Cdp, a: string, b: string): Promise<{ count: number; at: string }> {
  return cdp.eval(`(async () => {
    const read = async (data) => {
      const image = await createImageBitmap(await (await fetch('data:image/png;base64,' + data)).blob());
      const context = new OffscreenCanvas(image.width, image.height).getContext('2d');
      context.drawImage(image, 0, 0);
      return context.getImageData(0, 0, image.width, image.height);
    };
    const [a, b] = [await read(${JSON.stringify(a)}), await read(${JSON.stringify(b)})];
    if (a.width !== b.width || a.height !== b.height) return { count: Infinity, at: 'the size' };
    let count = 0, at = '';
    for (let i = 0; i < a.data.length; i += 4) {
      let off = 0;
      for (let k = 0; k < 3; k++) off = Math.max(off, Math.abs(a.data[i + k] - b.data[i + k]));
      if (off <= ${CHANNEL_TOLERANCE}) continue;
      if (!count++) at = (i / 4 % a.width) + ',' + Math.floor(i / 4 / a.width);
    }
    return { count, at };
  })()`);
}

/** Chrome has no window unless `--show` asks for one, to look on. */
const SHOW = process.argv.includes('--show');

/** Starts Chrome and waits for the port it chose. */
async function openChrome(profile: string) {
  const command = process.env.CHROME_PATH ?? CHROME[process.platform] ?? 'chrome';
  const flags = ['--no-first-run', '--no-default-browser-check', '--window-size=1250,900'];
  if (!SHOW) flags.push('--headless=new');
  // The same colours and the same way of the wheel on every screen, with a window or without
  flags.push('--force-color-profile=srgb', '--force-device-scale-factor=1');
  // Without these, loading a page waits for the user's keychain
  flags.push('--use-mock-keychain', '--password-store=basic');
  // A window that another one covers draws and answers all the same
  flags.push('--disable-backgrounding-occluded-windows', '--disable-renderer-backgrounding');
  const child = Bun.spawn(
    [command, '--remote-debugging-port=0', `--user-data-dir=${profile}`, ...flags, 'about:blank'],
    { stdout: 'ignore', stderr: 'ignore' },
  );
  const file = path.join(profile, 'DevToolsActivePort');
  for (let i = 0; i < 150 && !fs.existsSync(file); i++) await sleep(100);
  if (!fs.existsSync(file)) {
    child.kill();
    throw new Error(`${command} did not start; CHROME_PATH names another one`);
  }
  const port = Number(fs.readFileSync(file, 'utf8').split('\n')[0]);
  // A tab without a title is not ready, and would never answer
  for (let i = 0; i < 100; i++) {
    const tabs = (await (await fetch(`http://127.0.0.1:${port}/json`)).json()) as {
      type: string;
      title: string;
    }[];
    if (tabs.some(({ type, title }) => type === 'page' && title)) break;
    await sleep(100);
  }
  return { child, port };
}

/** Runs all steps on both engines and prints what differs; true when nothing does. */
export async function comparePages(): Promise<boolean> {
  const build = Bun.spawnSync([process.execPath, 'run', 'build'], { stderr: 'pipe' });
  if (build.exitCode !== 0) throw new Error(`the build failed\n${build.stderr}`);
  const ptys: FakePty[] = [];
  const serve = (clientRoot?: string) => {
    const paths = resolveServerPaths();
    return startLiveServer({
      paths: { ...paths, clientRoot: clientRoot ?? paths.clientRoot },
      loadConfig: () => ({ ...DEFAULT_CONFIG, ...CALM }),
      spawnPty: () => {
        const pty = new FakePty();
        ptys.push(pty);
        return pty;
      },
    });
  };
  const webtty2 = fs.mkdtempSync(path.join(os.tmpdir(), 'vt-compare-webtty-2-'));
  writeWebtty2Page(webtty2);
  const servers = { ghostty: await serve(webtty2), blood: await serve() };
  const profile = fs.mkdtempSync(path.join(os.tmpdir(), 'vt-compare-chrome-'));
  const chrome = await openChrome(profile);
  try {
    const cdp = await connectCdp(chrome.port);
    await keepMouseOut(cdp);
    const go = async (engine: keyof typeof servers): Promise<Seen[]> => {
      const page = pageOn(cdp, () => ptys[ptys.length - 1]);
      await page.size(...SIZE);
      const before = ptys.length;
      const live = servers[engine];
      live.store.create(engine);
      await cdp.navigate(`${live.base}/s/${engine}`);
      for (let i = 0; i < 100 && ptys.length === before; i++) await sleep(50);
      const loaded = await cdp.eval<string>(
        `performance.getEntriesByType('resource').map((entry) => entry.name).join(' ')`,
      );
      if (loaded.includes('blood-vt.wasm') !== (engine === 'blood')) {
        throw new Error(`the page for ${engine} loaded ${loaded}`);
      }
      await settled(cdp);
      const { log } = ptys[ptys.length - 1];
      const seen: Seen[] = [];
      let last: string | undefined;
      for (const [name, run] of STEPS) {
        const from = log.length;
        await Promise.resolve(run(page)).catch((cause) => {
          throw new Error(`${engine}, at "${name}"`, { cause });
        });
        const picture = await settled(cdp);
        const sent = log.slice(from);
        // Then the step is wrong, and would be the same on any engine
        if (picture === last && !sent.length) throw new Error(`"${name}" does nothing`);
        seen.push({ picture, title: await cdp.eval('document.title'), sent });
        last = (await page.scrollbarGone()) ?? picture;
      }
      return seen;
    };
    const ghostty = await go('ghostty');
    const blood = await go('blood');
    return await compareSeen(cdp, ghostty, blood);
  } finally {
    chrome.child.kill();
    await chrome.child.exited;
    for (const live of Object.values(servers)) live.close();
    for (const folder of [profile, webtty2]) {
      fs.rmSync(folder, { recursive: true, force: true, maxRetries: 5, retryDelay: 200 });
    }
  }
}

async function compareSeen(cdp: Cdp, ghostty: Seen[], blood: Seen[]): Promise<boolean> {
  let wrong = 0;
  fs.rmSync(OUT, { recursive: true, force: true });
  for (let i = 0; i < STEPS.length; i++) {
    const [a, b] = [ghostty[i], blood[i]];
    const { count, at } = await pixels(cdp, a.picture, b.picture);
    const found: string[] = [];
    if (count) found.push(`${count} pixels from ${at} on`);
    if (a.title.replace('ghostty', '') !== b.title.replace('blood', ''))
      found.push(`the title: ${a.title} | ${b.title}`);
    if (a.sent.join() !== b.sent.join())
      found.push(`what is sent: ${a.sent.join()} | ${b.sent.join()}`);
    if (!found.length) continue;
    if (!wrong++) console.log(`\nDIFFERENT in the page; pictures in ${OUT}`);
    console.log(`  ${i + 1}. ${STEPS[i][0]}: ${found.join('; ')}`);
    fs.mkdirSync(OUT, { recursive: true });
    fs.writeFileSync(path.join(OUT, `${i + 1}-ghostty.png`), Buffer.from(a.picture, 'base64'));
    fs.writeFileSync(path.join(OUT, `${i + 1}-blood.png`), Buffer.from(b.picture, 'base64'));
  }
  const sent = ghostty.reduce((sum, seen) => sum + seen.sent.length, 0);
  console.log(
    `\nthe page in Chrome: ${STEPS.length - wrong} of ${STEPS.length} steps the same (${sent} messages to the shell)`,
  );
  return wrong === 0;
}
