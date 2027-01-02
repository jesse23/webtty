// What a step does to a page, through Chrome's DevTools: output, keys, text and the mouse
// (service, ADR 079, ADR 084).

import { type Cdp, sleep } from '../scroll-bench/cdp';
import type { FakeShell } from './fake-shell';

type Point = readonly [x: number, y: number];

/** Keys held down, as DevTools counts them. */
export const ALT = 1;
export const CTRL = 2;
export const META = 4;
export const SHIFT = 8;

interface ButtonOptions {
  button?: 'left' | 'middle' | 'right';
  /** The keys held down meanwhile. */
  held?: number;
}

/** What a step can do with the page. */
export interface Page {
  /** Whether it takes a Mac's shortcuts. */
  readonly mac: boolean;
  /** Runs an expression in the page. */
  eval<T>(expression: string): Promise<T>;
  /** Waits until an expression in the page is true. */
  until(expression: string): Promise<void>;
  /** Prints `text`; done once the page has taken it in. */
  output(text: string): Promise<void>;
  /** Output that only sets something, and once the page has it, `then`. */
  after(text: string, then: () => Promise<void>): Promise<void>;
  keys(text: string): Promise<void>;
  press(...names: string[]): Promise<void>;
  /** One key of `KEYS`, or a letter, with others held down. */
  chord(key: string, held: number): Promise<void>;
  /** Text that an input method shows and has not handed over yet. */
  compose(text: string): Promise<void>;
  /** Text that comes without keys: from an input method, or the keyboard of a phone. */
  insert(text: string): Promise<void>;
  paste(text: string): Promise<void>;
  /** Copies what is selected, with the keyboard, and pastes the clipboard: both by the browser. */
  copyAndPaste(): Promise<void>;
  wheel(deltaY: number): Promise<void>;
  /** Moves the mouse to each place in turn, no button pressed. */
  move(...places: Point[]): Promise<void>;
  /** If the page shows its scrollbar: lets it go, and returns the picture once it is gone. */
  scrollbarGone(): Promise<string | undefined>;
  click(x: number, y: number, count: number, options?: ButtonOptions): Promise<void>;
  drag(from: Point, to: Point, options?: ButtonOptions): Promise<void>;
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

/**
 * Runs in the page before its own script. The scrollbar goes after a second and a half, and a
 * slow machine may take the picture before or after that. So what waits a second or longer waits
 * until the comparison calls `endLongTimers`, which says whether there was anything.
 */
const LONG_TIMERS = `(() => {
  const { setTimeout, clearTimeout } = window;
  const held = new Map();
  let last = 0;
  window.setTimeout = (run, ms, ...rest) => {
    if (!(ms >= 1000)) return setTimeout(run, ms, ...rest);
    held.set(--last, () => run(...rest));
    return last;
  };
  window.clearTimeout = (id) => held.delete(id) || clearTimeout(id);
  window.endLongTimers = () => {
    const runs = [...held.values()];
    held.clear();
    for (const run of runs) run();
    return runs.length > 0;
  };
})()`;

/** Makes the long timers of the pages that are opened from now on wait for the comparison. */
export const holdLongTimers = (cdp: Cdp) =>
  cdp.send('Page.addScriptToEvaluateOnNewDocument', { source: LONG_TIMERS });

interface Key {
  keyCode: number;
  /** Where it is on the keyboard, if that is not its name. */
  code?: string;
  /** What it types. */
  text?: string;
}

/** The keys that are not letters. */
const KEYS: Record<string, Key> = {
  Backspace: { keyCode: 8 },
  Tab: { keyCode: 9 },
  Enter: { keyCode: 13, text: '\r' },
  Escape: { keyCode: 27 },
  PageUp: { keyCode: 33 },
  End: { keyCode: 35 },
  Home: { keyCode: 36 },
  ArrowLeft: { keyCode: 37 },
  ArrowUp: { keyCode: 38 },
  ArrowRight: { keyCode: 39 },
  Delete: { keyCode: 46 },
  F1: { keyCode: 112 },
  F5: { keyCode: 116 },
  F12: { keyCode: 123 },
  ' ': { keyCode: 32, code: 'Space' },
  '0': { keyCode: 48, code: 'Digit0' },
  '=': { keyCode: 187, code: 'Equal' },
  '[': { keyCode: 219, code: 'BracketLeft' },
};
const keyOf = (name: string): Key =>
  KEYS[name] ?? { keyCode: name.toUpperCase().charCodeAt(0), code: `Key${name.toUpperCase()}` };

/**
 * Sets `copied` once the clipboard has what the page copied. Without the clipboard API the page
 * copies at once.
 */
const WATCH_COPIES = `(() => {
  const clipboard = navigator.clipboard;
  window.copied = !clipboard;
  for (const name of clipboard ? ['write', 'writeText'] : []) {
    const copy = clipboard[name].bind(clipboard);
    clipboard[name] = (...args) => copy(...args).finally(() => (window.copied = true));
  }
})()`;

/** The page that `cdp` shows at `scale`, with the shell it is connected to. */
export async function pageOn(cdp: Cdp, shell: FakeShell, scale: number): Promise<Page> {
  const mac = await cdp.eval<boolean>(`navigator.platform.startsWith('Mac')`);
  const own = ([x, y]: Point) => cdp.eval(`window.ownMouse = '${x},${y}'`);
  const mouse = async (type: string, at: Point, rest: object = {}) => {
    await own(at);
    const [x, y] = at;
    await cdp.send('Input.dispatchMouseEvent', { type, x, y, button: 'left', ...rest });
  };
  const key = async (name: string, { keyCode, code, text }: Key, modifiers = 0, rest = {}) => {
    const event = {
      key: name,
      code: code ?? (name.length > 1 ? name : undefined),
      windowsVirtualKeyCode: keyCode,
      modifiers,
    };
    await cdp.send('Input.dispatchKeyEvent', {
      type: text ? 'keyDown' : 'rawKeyDown',
      text,
      ...event,
      ...rest,
    });
    await cdp.send('Input.dispatchKeyEvent', { type: 'keyUp', ...event });
  };
  const until = async (expression: string) => {
    for (let i = 0; i < 250; i++) {
      if (await cdp.eval(`Boolean(${expression})`)) return;
      await sleep(20);
    }
    throw new Error(`it never comes to ${expression}`);
  };
  return {
    mac,
    eval: (expression) => cdp.eval(expression),
    until,
    output: (text) => shell.output(text),
    async after(text, then) {
      await shell.output(text);
      await then();
    },
    async keys(text) {
      for (const char of text)
        await key(char, { keyCode: char.toUpperCase().charCodeAt(0), text: char });
    },
    async press(...names) {
      for (const name of names) await key(name, keyOf(name));
    },
    chord: (name, held) => key(name, keyOf(name), held),
    async compose(text) {
      const end = text.length;
      await cdp.send('Input.imeSetComposition', { text, selectionStart: end, selectionEnd: end });
    },
    insert: (text) => cdp.text(text),
    async paste(text) {
      await cdp.eval(`(() => {
        const data = new DataTransfer();
        data.setData('text/plain', ${JSON.stringify(text)});
        const event = new ClipboardEvent('paste', { clipboardData: data, bubbles: true, cancelable: true });
        document.activeElement.dispatchEvent(event);
      })()`);
    },
    async copyAndPaste() {
      await cdp.eval(WATCH_COPIES);
      await key('c', keyOf('c'), mac ? META : CTRL | SHIFT);
      await until('window.copied');
      await key('v', keyOf('v'), mac ? META : CTRL, { commands: ['paste'] });
    },
    async wheel(deltaY) {
      await own([300, 300]);
      await cdp.wheel(300, 300, deltaY);
    },
    async scrollbarGone() {
      if (!(await cdp.eval<boolean>('endLongTimers()'))) return;
      // By its picture, not by the clock: a glide that moves once more shows it again. Its last
      // trace can be paler than what `scrollbarShown` looks at, so the picture also has to stay
      let before = '';
      for (let i = 0; i < 100; i++) {
        const now = await cdp.screenshot();
        if (now === before && !(await scrollbarShown(cdp, now))) return now;
        before = now;
        await sleep(80);
        await cdp.eval('endLongTimers()');
      }
      throw new Error('the scrollbar stays');
    },
    async move(...places) {
      for (const place of places) {
        await mouse('mouseMoved', place, { button: 'none' });
        // The page looks at most once in 16 ms for what is under the mouse
        await sleep(50);
      }
    },
    async click(x, y, count, { button = 'left', held = 0 } = {}) {
      for (let clickCount = 1; clickCount <= count; clickCount++) {
        const rest = { clickCount, button, modifiers: held };
        await mouse('mousePressed', [x, y], rest);
        await mouse('mouseReleased', [x, y], rest);
      }
    },
    async drag(from, to, { button = 'left', held = 0 } = {}) {
      const rest = { button, modifiers: held };
      const middle: Point = [(from[0] + to[0]) / 2, (from[1] + to[1]) / 2];
      await mouse('mousePressed', from, { ...rest, clickCount: 1 });
      await mouse('mouseMoved', middle, { ...rest, buttons: 1 });
      await mouse('mouseMoved', to, { ...rest, buttons: 1 });
      await mouse('mouseReleased', to, { ...rest, clickCount: 1 });
    },
    async size(width, height) {
      const metrics = { width, height, deviceScaleFactor: scale, mobile: false };
      await cdp.send('Emulation.setDeviceMetricsOverride', metrics);
    },
  };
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
