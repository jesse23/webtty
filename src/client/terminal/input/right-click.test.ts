import { describe, expect, test } from 'bun:test';
import { terminalContext } from '../../test-support/fake-terminal-context';
import { RecordingTarget } from '../../test-support/recording-target';
import { loadEngine } from '../../test-support/wasm';
import {
  MenuSource,
  pressToApp,
  type RightClickAction,
  type RightClickBehavior,
  RightClickMenu,
  rightClickAction,
} from './right-click';

describe('pressToApp', () => {
  test('a press is the app’s only while it tracks the mouse and Shift is up', () => {
    expect(pressToApp(true, false)).toBe(true);
    expect(pressToApp(true, true)).toBe(false);
    expect(pressToApp(false, false)).toBe(false);
    expect(pressToApp(false, true)).toBe(false);
  });
});

describe('rightClickAction', () => {
  const behaviors: RightClickBehavior[] = ['contextMenu', 'copyPaste', 'paste', 'none'];

  /** What `behavior` does when the app does not take the click. */
  const own = (behavior: RightClickBehavior, hasSelection: boolean): RightClickAction =>
    ({
      contextMenu: 'menu' as const,
      copyPaste: hasSelection ? ('copy' as const) : ('menu' as const),
      paste: 'paste' as const,
      none: 'none' as const,
    })[behavior];

  for (const tracking of [false, true]) {
    for (const shiftKey of [false, true]) {
      for (const fromKeyboard of [false, true]) {
        for (const behavior of behaviors) {
          for (const hasSelection of [false, true]) {
            const toApp = tracking && !shiftKey && !fromKeyboard;
            const expected = toApp ? 'app' : own(behavior, hasSelection);
            test(`tracking ${tracking}, shift ${shiftKey}, keyboard ${fromKeyboard}, ${behavior}, selection ${hasSelection}: ${expected}`, () => {
              expect(
                rightClickAction({ tracking, shiftKey, fromKeyboard, behavior, hasSelection }),
              ).toBe(expected);
            });
          }
        }
      }
    }
  }

  test('an unknown behaviour shows the menu', () => {
    const behavior = 'webtty' as RightClickBehavior;
    expect(
      rightClickAction({
        tracking: false,
        shiftKey: false,
        fromKeyboard: false,
        behavior,
        hasSelection: true,
      }),
    ).toBe('menu');
  });
});

describe('MenuSource', () => {
  const right = { button: 2, ctrlKey: false };

  test('a menu after a right press is from the button, on press or after release', () => {
    const s = new MenuSource();
    s.press(right);
    expect(s.fromKeyboard({ button: 2 })).toBe(false);
    // Windows: the menu comes after the release; Chrome may report button 0
    s.press(right);
    expect(s.fromKeyboard({ button: 0 })).toBe(false);
  });

  test('a macOS Ctrl+click menu is from the button', () => {
    const s = new MenuSource();
    s.press({ button: 0, ctrlKey: true });
    expect(s.fromKeyboard({ button: 0 })).toBe(false);
  });

  test('a menu with no press before it, or after a key, is from the keyboard', () => {
    const s = new MenuSource();
    expect(s.fromKeyboard({ button: 0 })).toBe(true);
    s.press(right);
    s.key();
    expect(s.fromKeyboard({ button: 0 })).toBe(true);
    s.press({ button: 0, ctrlKey: false });
    expect(s.fromKeyboard({ button: 0 })).toBe(true);
  });

  test('a press is used up by one menu', () => {
    const s = new MenuSource();
    s.press(right);
    expect(s.fromKeyboard({ button: 0 })).toBe(false);
    expect(s.fromKeyboard({ button: 0 })).toBe(true);
  });
});

describe('RightClickMenu', () => {
  // Every contextmenu goes through one handler: the app's right button cancels the menu,
  // and otherwise rightClickBehavior decides (ADR 051).
  async function setup(rightClickBehavior: RightClickBehavior) {
    const loaded = await loadEngine();
    const term = loaded.createTerminal(20, 2);
    term.write('hello');
    const calls: string[] = [];
    let selection = '';
    let pastes = 0;
    const container = new RecordingTarget('container');
    const terminal = terminalContext({
      element: container,
      engine: term,
      options: { rightClickBehavior },
    });
    const selectionOf = {
      getSelection: () => selection,
      copySelection: () => {
        calls.push(`copy ${selection}`);
        return true;
      },
      clearSelection: () => {
        calls.push('clear');
        selection = '';
      },
      prepareContextMenu: () => void calls.push('menu'),
    };
    const controller = new RightClickMenu(terminal, selectionOf, () => pastes++);
    /** A right-click (press, then menu), or a keyboard menu; whether the menu was cancelled. */
    const menu = (opts: { shiftKey?: boolean; keyboard?: boolean } = {}) => {
      let cancelled = false;
      if (opts.keyboard) container.dispatch({ type: 'keydown' });
      else container.dispatch({ type: 'mousedown', button: 2, ctrlKey: false } as never);
      container.dispatch({
        type: 'contextmenu',
        button: opts.keyboard ? 0 : 2,
        shiftKey: opts.shiftKey ?? false,
        clientX: 1,
        clientY: 1,
        preventDefault: () => {
          cancelled = true;
        },
      } as unknown as Event);
      return cancelled;
    };
    return {
      menu,
      calls,
      pastes: () => pastes,
      controller,
      container,
      select: (text: string) => {
        selection = text;
      },
      track: (on: boolean) => term.write(on ? '\x1b[?1000h' : '\x1b[?1000l'),
      free: () => term.free(),
    };
  }

  test('contextMenu shows the menu; while the app tracks the mouse only Shift or the keyboard do', async () => {
    const t = await setup('contextMenu');
    expect(t.menu()).toBe(false);
    t.track(true);
    expect(t.menu()).toBe(true);
    expect(t.menu({ shiftKey: true })).toBe(false);
    expect(t.menu({ keyboard: true })).toBe(false);
    expect(t.calls).toEqual(['menu', 'menu', 'menu']);
    t.free();
  });

  test('copyPaste copies and clears a selection, or shows the menu without one', async () => {
    const t = await setup('copyPaste');
    expect(t.menu()).toBe(false);
    t.select('hello');
    expect(t.menu()).toBe(true);
    expect(t.calls).toEqual(['menu', 'copy hello', 'clear']);
    t.track(true);
    t.select('hello');
    expect(t.menu()).toBe(true);
    expect(t.calls.length).toBe(3);
    t.free();
  });

  test('paste asks for a paste with no menu; none does nothing', async () => {
    const p = await setup('paste');
    expect(p.menu()).toBe(true);
    p.track(true);
    expect(p.menu()).toBe(true);
    expect(p.menu({ shiftKey: true })).toBe(true);
    expect(p.pastes()).toBe(2);
    p.free();
    const n = await setup('none');
    expect(n.menu()).toBe(true);
    expect(n.menu({ keyboard: true })).toBe(true);
    expect(n.calls).toEqual([]);
    expect(n.pastes()).toBe(0);
    n.free();
  });

  test('adds its three capture listeners in their order; dispose removes them, once', async () => {
    const { controller, container, free } = await setup('none');
    expect(container.added.map((r) => [r.type, r.capture])).toEqual([
      ['mousedown', true],
      ['keydown', true],
      ['contextmenu', true],
    ]);
    controller.dispose();
    expect(container.active).toEqual([]);
    controller.dispose();
    expect(container.removed).toHaveLength(3);
    free();
  });
});
