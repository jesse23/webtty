// What a step does to a page, through Chrome's DevTools: output, keys and the mouse, and the
// picture once it stays the same (service, ADR 079).

import type { FakePty } from '../../src/test-support/fake-pty';
import { type Cdp, sleep } from '../scroll-bench/cdp';

type Point = readonly [x: number, y: number];

/** What a step can do with the page. */
export interface Page {
  output(text: string): void;
  /** Output that only sets something, and once the page has it, `then`. */
  after(text: string, then: () => Promise<void>): Promise<void>;
  keys(text: string): Promise<void>;
  press(...names: string[]): Promise<void>;
  paste(text: string): Promise<void>;
  wheel(deltaY: number): Promise<void>;
  /** After a turn of the wheel: the picture once the scrollbar that it showed is gone. */
  scrollbarGone(): Promise<string | undefined>;
  click(x: number, y: number, count: number): Promise<void>;
  drag(from: Point, to: Point): Promise<void>;
  size(width: number, height: number): Promise<void>;
}

/**
 * Runs in the page before its own script. The window can be seen, so the mouse of whoever
 * sits there can be over it, and a stray move pulls a selection along. Only what the
 * comparison sends, at the place it names first, gets through.
 */
const OWN_MOUSE_ONLY = `(() => {
  window.ownMouse = '';
  const kinds = 'move down up over out enter leave'.split(' ');
  const types = [...kinds.flatMap((kind) => ['mouse' + kind, 'pointer' + kind]), 'click', 'dblclick',
    'auxclick', 'contextmenu', 'wheel'];
  for (const type of types) addEventListener(type, (event) => {
    if (event.clientX + ',' + event.clientY === window.ownMouse) return;
    event.preventDefault();
    event.stopImmediatePropagation();
  }, { capture: true, passive: false });
})()`;

/** Lets no mouse but the comparison's reach the pages that are opened from now on. */
export const keepMouseOut = (cdp: Cdp) =>
  cdp.send('Page.addScriptToEvaluateOnNewDocument', { source: OWN_MOUSE_ONLY });

const KEY_CODES: Record<string, number> = {
  Enter: 13,
  Tab: 9,
  Escape: 27,
  Home: 36,
  ArrowLeft: 37,
  ArrowUp: 38,
};

/** The page that `cdp` shows, with the shell it is connected to. */
export function pageOn(cdp: Cdp, pty: () => FakePty): Page {
  let scrolled = false;
  const own = ([x, y]: Point) => cdp.eval(`window.ownMouse = '${x},${y}'`);
  const mouse = async (type: string, at: Point, rest: object = {}) => {
    await own(at);
    const [x, y] = at;
    await cdp.send('Input.dispatchMouseEvent', { type, x, y, button: 'left', ...rest });
  };
  const key = async (name: string, code: number, text?: string) => {
    const event = {
      key: name,
      code: name.length > 1 ? name : undefined,
      windowsVirtualKeyCode: code,
    };
    await cdp.send('Input.dispatchKeyEvent', {
      type: text ? 'keyDown' : 'rawKeyDown',
      text,
      ...event,
    });
    await cdp.send('Input.dispatchKeyEvent', { type: 'keyUp', ...event });
  };
  return {
    output: (text) => pty().emitData(text),
    async after(text, then) {
      pty().emitData(text);
      await settled(cdp);
      await then();
    },
    async keys(text) {
      for (const char of text) await key(char, char.toUpperCase().charCodeAt(0), char);
    },
    async press(...names) {
      for (const name of names)
        await key(name, KEY_CODES[name], name === 'Enter' ? '\r' : undefined);
    },
    async paste(text) {
      await cdp.eval(`(() => {
        const data = new DataTransfer();
        data.setData('text/plain', ${JSON.stringify(text)});
        const event = new ClipboardEvent('paste', { clipboardData: data, bubbles: true, cancelable: true });
        document.activeElement.dispatchEvent(event);
      })()`);
    },
    async wheel(deltaY) {
      await own([300, 300]);
      await cdp.wheel(300, 300, deltaY);
      scrolled = true;
    },
    async scrollbarGone() {
      // By its picture, not by the clock: a glide that moves once more shows it again
      for (let i = 0; scrolled && i < 100; i++) {
        const now = await cdp.screenshot();
        if (!(await scrollbarShown(cdp, now))) {
          scrolled = false;
          return now;
        }
        await sleep(80);
      }
      if (scrolled) throw new Error('the scrollbar stays');
    },
    async click(x, y, count) {
      for (let clickCount = 1; clickCount <= count; clickCount++) {
        await mouse('mousePressed', [x, y], { clickCount });
        await mouse('mouseReleased', [x, y], { clickCount });
      }
    },
    async drag(from, to) {
      await mouse('mousePressed', from, { clickCount: 1 });
      await mouse('mouseMoved', [(from[0] + to[0]) / 2, (from[1] + to[1]) / 2], { buttons: 1 });
      await mouse('mouseMoved', to, { buttons: 1 });
      await mouse('mouseReleased', to, { clickCount: 1 });
    },
    async size(width, height) {
      const metrics = { width, height, deviceScaleFactor: 1, mobile: false };
      await cdp.send('Emulation.setDeviceMetricsOverride', metrics);
    },
  };
}

/** The picture once it stays the same. */
export async function settled(cdp: Cdp): Promise<string> {
  let last = '';
  for (let i = 0; i < 40; i++) {
    await sleep(80);
    const now = await cdp.screenshot();
    if (now === last) return now;
    last = now;
  }
  return last;
}

/** Whether a picture has the scrollbar: half way down, its right edge is not all black. */
function scrollbarShown(cdp: Cdp, picture: string): Promise<boolean> {
  return cdp.eval(`(async () => {
    const data = await fetch('data:image/png;base64,' + ${JSON.stringify(picture)});
    const image = await createImageBitmap(await data.blob());
    const context = new OffscreenCanvas(image.width, image.height).getContext('2d');
    context.drawImage(image, 0, 0);
    const edge = context.getImageData(image.width - 20, image.height >> 1, 20, 1).data;
    return edge.some((value, i) => i % 4 < 3 && value);
  })()`);
}
