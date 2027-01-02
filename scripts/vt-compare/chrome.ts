// A Chrome with a profile of its own and one page, for the comparisons in the browser (service,
// ADR 079, ADR 084).

import fs from 'node:fs';
import path from 'node:path';
import { type Cdp, connectCdp, sleep } from '../scroll-bench/cdp';
import { holdLongTimers, keepMouseOut } from './page-input';

const CHROME: Partial<Record<NodeJS.Platform, string>> = {
  darwin: '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome',
  linux: 'google-chrome',
};

/** A name for this computer that is not localhost: over http, Chrome has no clipboard API there. */
export const PLAIN_HOST = 'plain.test';

export interface Chrome {
  /** The page that it shows. */
  cdp: Cdp;
  close(): Promise<void>;
}

/**
 * Starts Chrome for a screen with `scale` device pixels to a CSS pixel, and waits for its page.
 * It has no window unless `show` asks for one.
 */
export async function openChrome(profile: string, show: boolean, scale = 1): Promise<Chrome> {
  const command = process.env.CHROME_PATH ?? CHROME[process.platform] ?? 'chrome';
  const flags = ['--no-first-run', '--no-default-browser-check', '--window-size=1250,900'];
  if (!show) flags.push('--headless=new');
  // The same colours on every screen, with a window or without
  flags.push('--force-color-profile=srgb', `--force-device-scale-factor=${scale}`);
  // On Linux, at two device pixels, Chrome sometimes draws letters between the pixels and
  // sometimes not, and their height changes with it. So never
  flags.push('--disable-font-subpixel-positioning');
  // Without these, loading a page waits for the user's keychain
  flags.push('--use-mock-keychain', '--password-store=basic');
  flags.push(`--host-resolver-rules=MAP ${PLAIN_HOST} 127.0.0.1`);
  // A window that another one covers draws and answers all the same
  flags.push('--disable-backgrounding-occluded-windows', '--disable-renderer-backgrounding');
  const child = Bun.spawn(
    [command, '--remote-debugging-port=0', `--user-data-dir=${profile}`, ...flags, 'about:blank'],
    { stdout: 'ignore', stderr: 'ignore' },
  );
  const close = async () => {
    child.kill();
    await child.exited;
  };
  try {
    const cdp = await connectCdp(await readyPort(profile));
    await keepMouseOut(cdp);
    await holdLongTimers(cdp);
    return { cdp, close };
  } catch (cause) {
    await close();
    throw new Error(`${command} did not start; CHROME_PATH names another one`, { cause });
  }
}

/** The port that Chrome chose, once it has a page that answers. */
async function readyPort(profile: string): Promise<number> {
  const file = path.join(profile, 'DevToolsActivePort');
  for (let i = 0; i < 150 && !fs.existsSync(file); i++) await sleep(100);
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
  return port;
}
