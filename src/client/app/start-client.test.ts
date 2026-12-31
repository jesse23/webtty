import { afterEach, describe, expect, spyOn, test } from 'bun:test';
import { type FakeClientEnv, fakeClientEnv } from '../test-support/fake-client-env';
import type { ListenerRecord } from '../test-support/recording-target';
import { type Disposable, FitAddon } from '../vendor/ghostty-web';
import { DARK_QUERY } from './client-theme';
import { startClient } from './start-client';

let fake: FakeClientEnv;
let client: Disposable | undefined;

afterEach(async () => {
  client?.dispose();
  client = undefined;
  await fake.dom.close();
});

async function start(options: Parameters<typeof fakeClientEnv>[0] = {}): Promise<FakeClientEnv> {
  fake = fakeClientEnv(options);
  client = await startClient(fake.env);
  return fake;
}

const key = (r: ListenerRecord): string => `${r.target}${r.capture ? ' capture' : ''} ${r.type}`;

/**
 * Every app listener the root adds, in the order it adds them, with the step that adds it
 * (the SPEC's 13 steps; the find bar's own listeners are on its own elements).
 */
const INSTALL_ORDER: [owner: string, listener: string][] = [
  ['composer', 'container compositionstart'],
  ['composer', 'container compositionupdate'],
  ['composer', 'container compositionend'],
  ['composer', 'container focusout'],
  ['layout', 'window resize'],
  ['repaint on visible', 'document visibilitychange'],
  ['kitty overlay', 'document visibilitychange'],
  ['clipboard arming', 'window capture keydown'],
  ['clipboard arming', 'window capture mousedown'],
  ['clipboard arming', 'window capture paste'],
  ['clipboard arming', 'window capture drop'],
  ['tab title attended', 'container focusin'],
  ['tab title attended', 'window capture keydown'],
  ['notifier user input', 'window capture keydown'],
  ['notifier user input', 'window capture mousedown'],
  ['notifier attended', 'container focusin'],
  ['title and notifier attended', 'document visibilitychange'],
  ['notifier attended', 'window capture keydown'],
  ['key dispatcher', 'container capture keydown'],
  ['font zoom', 'window capture keydown'],
  ['paste', 'container capture paste'],
];

/** The SPEC's per-target listener table ("The client composition root"). */
const SPEC_TABLE: Record<string, string[]> = {
  'window capture keydown': [
    'clipboard arming',
    'tab title attended',
    'notifier user input',
    'notifier attended',
    'font zoom',
  ],
  'window capture mousedown': ['clipboard arming', 'notifier user input'],
  'container focusin': ['tab title attended', 'notifier attended'],
  'container capture keydown': ['key dispatcher'],
  'document visibilitychange': [
    'repaint on visible',
    'kitty overlay',
    'title and notifier attended',
  ],
};

describe('startClient', () => {
  test('bootstraps the session, config, engine and terminal in #terminal', async () => {
    await start({ config: { theme: { background: '#101010', padding: '#202020' } } });
    expect(fake.fetched).toEqual(['/api/config']);
    expect(fake.engines).toEqual(['/ghostty-vt-small.wasm']);
    expect(fake.terminalOptions[0]?.theme).toEqual({ background: '#101010' });
    expect(fake.term.calls[0]).toBe('open:#terminal');
    expect(fake.container.style.background).toBe('#202020');
    expect(fake.dom.document.title).toBe('work | webtty');
    expect(fake.sockets.last().url).toBe(
      'ws://localhost/ws/work/pty?cols=80&rows=24&flow=1&sizes=1',
    );
  });

  test('auto changes the theme, then the scheme, on the terminal it has (ADR 078)', async () => {
    const light = { background: '#fafafa', purple: '#700070', padding: '#eeeeee' };
    await start({ config: { theme: { background: '#101010' }, lightTheme: light } });
    expect(fake.terminalOptions[0]).toMatchObject({
      theme: { background: '#101010' },
      colorScheme: 'dark',
    });
    fake.term.attachRenderer();
    const set: unknown[] = [];
    fake.term.options = new Proxy(fake.term.options, {
      set: (_target, key, value) => set.push([key, value]) > 0,
    });
    const query = fake.win.queries.find((q) => q.media === DARK_QUERY);
    if (query) query.matches = false;
    query?.dispatch({ type: 'change' });
    expect(set).toEqual([
      ['theme', { background: '#fafafa', magenta: '#700070' }],
      ['colorScheme', 'light'],
    ]);
    expect(fake.sockets.sockets).toHaveLength(1);
    expect(fake.terminalOptions).toHaveLength(1);
    client?.dispose();
    expect(query?.active).toEqual([]);
  });

  test('a page outside /s/ is the main session', async () => {
    await start({ url: 'http://localhost/' });
    expect(fake.sockets.last().url).toContain('/ws/main/pty');
  });

  test('adds the listeners in the documented order, as the SPEC table lists per target', async () => {
    await start();
    expect(fake.timeline.map(key)).toEqual(INSTALL_ORDER.map(([, listener]) => listener));
    for (const [target, owners] of Object.entries(SPEC_TABLE)) {
      const inOrder = INSTALL_ORDER.filter(([, l]) => l === target).map(([owner]) => owner);
      expect(inOrder).toEqual(owners);
    }
    // The DPR watch listens on its media query, once.
    expect(fake.win.queries.map((q) => q.active.map((r) => r.type))).toEqual([['change']]);
  });

  test('subscribes to the terminal emitters in the documented order', async () => {
    await start();
    expect(fake.term.subscriptions).toEqual([
      // 2. smooth scroll follows the terminal's own moves and resizes
      'onScroll',
      'onResize',
      // 4. clipboard, 5. tab title, 6. notifications
      'onClipboardWrite',
      'onTitleChange',
      'onBell',
      'onDesktopNotification',
      // 9. find, 12. input and size, 13. paste
      'onFindChange',
      'onData',
      'onResize',
      'onPasteRequest',
    ]);
  });

  test('connects with the size that fits, not the default one', async () => {
    fake = fakeClientEnv();
    const g = globalThis as { window?: unknown };
    const hadWindow = 'window' in g;
    const saved = g.window;
    g.window = fake.dom.window; // FitAddon's getComputedStyle
    for (const [name, value] of Object.entries({ clientWidth: 930, clientHeight: 1020 })) {
      Object.defineProperty(fake.container, name, { value, configurable: true });
    }
    Object.assign(fake.term, { element: fake.container });
    Object.assign(fake.term.attachRenderer(), {
      getMetrics: () => ({ width: 10, height: 20, baseline: 15 }),
      setScrollOffset: () => {},
    });
    try {
      client = await startClient(fake.env);
    } finally {
      if (hadWindow) g.window = saved;
      else delete g.window;
    }
    expect(fake.sockets.last().url).toContain('?cols=93&rows=51&');
  });

  test('on open: the size goes out, then the focus state is resynced', async () => {
    await start();
    const socket = fake.sockets.last();
    const sentAtResync: string[][] = [];
    fake.term.resyncFocus = () => {
      sentAtResync.push([...socket.sent]);
    };
    socket.open();
    expect(sentAtResync).toEqual([[JSON.stringify({ type: 'resize', cols: 80, rows: 24 })]]);
  });

  test('output is written through the graphics, then acknowledged after the parse', async () => {
    await start();
    const socket = fake.sockets.last();
    socket.open();
    const sentAtWrite: number[] = [];
    const write = fake.term.write.bind(fake.term);
    fake.term.write = (data, callback) => {
      sentAtWrite.push(socket.sent.length);
      write(data, callback);
    };
    // A graphics command is taken out of the text the terminal sees.
    socket.receive('a\x1b_Ga=d\x1b\\b');
    expect(fake.term.output).toBe('ab');
    expect(socket.sent).toHaveLength(1);
    // The idle ack runs on the env's clock, 100 ms after the output stops.
    fake.clock.advance(100);
    expect(socket.sent.at(-1)).toBe(JSON.stringify({ type: 'ack', chars: 10 }));
    // A full ack window is acknowledged at once, after it was written.
    socket.receive('x'.repeat(64 * 1024));
    // Two writes for the text either side of the command, then one before the second ack.
    expect(sentAtWrite).toEqual([1, 1, 2]);
    expect(socket.sent.at(-1)).toBe(JSON.stringify({ type: 'ack', chars: 10 + 64 * 1024 }));
  });

  test('typed input and grid resizes go to the open socket', async () => {
    await start();
    const socket = fake.sockets.last();
    socket.open();
    fake.term.fire('onData', 'ls\r');
    fake.term.resize(100, 30);
    expect(socket.sent.slice(1)).toEqual([
      'ls\r',
      JSON.stringify({ type: 'resize', cols: 100, rows: 30 }),
    ]);
  });

  test('behind ConPTY the grid resizes at the repaint in the output, and is placed again', async () => {
    await start({ config: { conpty: true } });
    const grid = { cols: 100, rows: 30 };
    const propose = spyOn(FitAddon.prototype, 'proposeDimensions').mockImplementation(() => grid);
    try {
      // The first fit does not wait
      fake.clock.frame();
      const socket = fake.sockets.last();
      socket.open();
      fake.term.calls.length = socket.sent.length = 0;
      Object.assign(grid, { cols: 90, rows: 40 });
      fake.observers.observers[0].resize();
      fake.clock.frame();
      const size = JSON.stringify({ type: 'resize', cols: 90, rows: 40 });
      expect(socket.sent).toEqual([size]);
      expect(fake.term.calls).toEqual(['syncCellPixelSize']);
      socket.receive('line 1\r\n\x1b[?25l\x1b[Hline 1');
      expect(fake.term.written.slice(-3)).toEqual(['line 1\r\n', '\x1b[?25l', '\x1b[Hline 1']);
      fake.clock.frame();
      expect(fake.term.calls).toEqual(['syncCellPixelSize', 'resize:90x40', 'syncCellPixelSize']);
      expect(socket.sent).toEqual([size]);
    } finally {
      propose.mockRestore();
    }
  });

  test('a lost socket reconnects on the env clock', async () => {
    await start();
    fake.sockets.last().open();
    fake.sockets.last().serverClose(1006);
    expect(fake.term.output).toContain('Connection lost. Reconnecting in 2s...');
    fake.clock.advance(2000);
    expect(fake.sockets.sockets).toHaveLength(2);
  });

  test('Cmd+K on a Mac reaches the clear through the key dispatcher', async () => {
    await start({ platform: 'MacIntel' });
    const { KeyboardEvent } = fake.dom.window;
    fake.container.dispatchEvent(
      new KeyboardEvent('keydown', { code: 'KeyK', key: 'k', metaKey: true, bubbles: true }),
    );
    expect(fake.term.calls).toContain('clearScreen');
  });

  test('kitty replies go out on the socket; the find field knows the find keys', async () => {
    await start({ platform: 'MacIntel' });
    const socket = fake.sockets.last();
    socket.open();
    socket.receive('\x1b_Ga=q,i=31,s=1,v=1,f=24;AAAA\x1b\\');
    expect(socket.sent.at(-1)).toBe('\x1b_Gi=31;OK\x1b\\');
    const { KeyboardEvent } = fake.dom.window;
    fake.container.dispatchEvent(
      new KeyboardEvent('keydown', { code: 'KeyF', key: 'f', metaKey: true, bubbles: true }),
    );
    const input = fake.dom.document.getElementById('find-bar-input') as HTMLInputElement;
    input.dispatchEvent(
      new KeyboardEvent('keydown', { code: 'Escape', key: 'Escape', bubbles: true }),
    );
    expect(fake.term.calls).toContain('endFind');
  });

  test('bells and notifications in the replay are ignored, later ones mark the title', async () => {
    await start();
    const socket = fake.sockets.last();
    socket.open();
    socket.receive('replayed');
    fake.term.fire('onBell');
    expect(fake.dom.document.title).toBe('work | webtty');
    // The replay ended with the short message before this one.
    socket.receive('live');
    // Without the Notification API, a notification is the bell mark (ADR 056).
    fake.term.fire('onDesktopNotification', { title: 'done', body: '' });
    expect(fake.dom.document.title).toBe('🔔 work | webtty');
  });

  test('Ctrl+V pastes what the clipboard reads', async () => {
    await start();
    Object.defineProperty(fake.env.navigator, 'clipboard', {
      value: { readText: async () => 'pasted' },
    });
    fake.sockets.last().open();
    const { KeyboardEvent } = fake.dom.window;
    fake.container.dispatchEvent(
      new KeyboardEvent('keydown', { code: 'KeyV', key: 'v', ctrlKey: true, bubbles: true }),
    );
    await Promise.resolve();
    expect(fake.term.calls).toContain('paste:pasted');
  });

  test('the scroll hooks are attached; font zoom fits at once', async () => {
    await start();
    expect(fake.term.wheelHandler).toBeDefined();
    expect(fake.term.wheelPace).toBeDefined();
    expect(fake.term.beforeRender).toBeDefined();
    const { KeyboardEvent } = fake.dom.window;
    fake.win.dispatch(new KeyboardEvent('keydown', { key: '=', code: 'Equal', ctrlKey: true }));
    expect(fake.term.options.fontSize).toBe(15);
  });

  test("the edge strips copy the part of the renderer's canvas in view", async () => {
    fake = fakeClientEnv();
    const { document, HTMLCanvasElement } = fake.dom.window;
    // happy-dom has no 2D context: this document's canvases get one that logs which
    // canvas the strips copy.
    const copied: unknown[] = [];
    const create = document.createElement.bind(document);
    document.createElement = ((tag: string) => {
      const el = create(tag);
      if (el instanceof HTMLCanvasElement) {
        el.getContext = (() => ({
          drawImage: (src: unknown) => copied.push(src),
        })) as unknown as HTMLCanvasElement['getContext'];
      }
      return el;
    }) as Document['createElement'];
    client = await startClient(fake.env);
    // An 800x400 terminal canvas, first in a 809x407 box as open() puts it, so both strips
    // show after a fit.
    const canvas = create('canvas');
    canvas.width = 800;
    canvas.height = 400;
    for (const [el, sizes] of [
      [canvas, { offsetLeft: 0, offsetTop: 0, offsetWidth: 800, offsetHeight: 400 }],
      [fake.container, { clientWidth: 809, clientHeight: 407 }],
    ] as const) {
      for (const [name, value] of Object.entries(sizes)) {
        Object.defineProperty(el, name, { value, configurable: true });
      }
    }
    fake.container.prepend(canvas);
    const view = create('canvas');
    view.width = 800;
    view.height = 400;
    const renderer = fake.term.attachRenderer();
    // The fit sizes the grid from the container and the renderer's cell size.
    Object.assign(fake.term, { element: fake.container });
    Object.assign(renderer, {
      getMetrics: () => ({ width: 10, height: 20, baseline: 15 }),
      setScrollOffset: () => {},
      visibleArea: { canvas: view, y: 0, height: 400, lastLine: 399 },
    });
    // Font zoom fits at once; the strips then paint on the next frame.
    // FitAddon reads the padding through the global window's getComputedStyle, in the
    // zoom's fit and in the refit its grid resize schedules for the next frame.
    const g = globalThis as { window?: unknown };
    const hadWindow = 'window' in g;
    const saved = g.window;
    g.window = fake.dom.window;
    try {
      const { KeyboardEvent } = fake.dom.window;
      fake.win.dispatch(new KeyboardEvent('keydown', { key: '=', code: 'Equal', ctrlKey: true }));
      fake.clock.frame();
    } finally {
      if (hadWindow) g.window = saved;
      else delete g.window;
    }
    // The bottom and right strips each copy from the renderer's canvas in view.
    expect(copied.length).toBe(2);
    expect(copied.every((src) => src === view)).toBe(true);
  });

  test('dispose removes every listener, view and hook, and closes the socket; twice is a no-op', async () => {
    await start();
    const socket = fake.sockets.last();
    socket.open();
    const body = fake.dom.document.body;
    expect(body.children.length).toBeGreaterThan(1);
    client?.dispose();
    client?.dispose();
    expect(fake.win.active).toEqual([]);
    expect(fake.docListeners.active).toEqual([]);
    expect(fake.containerListeners.active).toEqual([]);
    expect(fake.win.queries.flatMap((q) => q.active)).toEqual([]);
    expect(fake.observers.observers.every((o) => o.disconnected)).toBe(true);
    expect(socket.closedBy).toBeDefined();
    expect(fake.term.wheelHandler).toBeUndefined();
    expect(fake.term.calls.at(-1)).toBe('dispose');
    expect([...body.children].map((el) => el.id)).toEqual(['terminal']);
    expect(fake.container.children).toHaveLength(0);
    expect(fake.clock.pending).toEqual({ timers: 0, frames: 0 });
  });
});
