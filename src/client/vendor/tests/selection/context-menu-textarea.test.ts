import { describe, expect, test } from 'bun:test';
import { ManualClock } from '../../../test-support/manual-clock';
import { RecordingTarget } from '../../../test-support/recording-target';
import {
  CONTEXT_MENU_RESET_DELAY_MS,
  ContextMenuTextarea,
} from '../../terminal/selection/context-menu-textarea';
import { FakeTextarea, fire } from '../support/selection-fixture';

// The textarea a right-click menu opens on: shown at the pointer with the selection, and
// hidden again by the first click, contextmenu or blur after the menu opens.

function menu() {
  const textarea = new FakeTextarea();
  const doc = new RecordingTarget('document');
  const clock = new ManualClock();
  const shown = new ContextMenuTextarea(textarea.element, doc as unknown as Document, clock);
  return { textarea, doc, clock, menu: shown };
}

describe('ContextMenuTextarea', () => {
  test('shows the textarea at the pointer holding the selected text, focused', () => {
    const { textarea, menu: m } = menu();
    m.show({ clientX: 12, clientY: 34 }, 'picked');
    expect(textarea.style).toEqual({
      position: 'fixed',
      left: '12px',
      top: '34px',
      width: '1px',
      height: '1px',
      zIndex: '1000',
      pointerEvents: 'auto',
    });
    expect(textarea.value).toBe('picked');
    expect(textarea.calls).toEqual(['select', 'range 0-6', 'focus']);
  });

  test('with nothing selected, the textarea is empty and the menu still opens on it', () => {
    const { textarea, menu: m } = menu();
    textarea.value = 'stale';
    m.show({ clientX: 0, clientY: 0 }, '');
    expect(textarea.value).toBe('');
    expect(textarea.calls.at(-1)).toBe('focus');
  });

  test.each(['click', 'contextmenu', 'blur'])(
    'a %s after the delay hides the textarea and drops the other listeners',
    (type) => {
      const { textarea, doc, clock, menu: m } = menu();
      m.show({ clientX: 12, clientY: 34 }, 'picked');
      // Nothing listens until the menu has had time to open
      clock.advance(CONTEXT_MENU_RESET_DELAY_MS - 1);
      expect(doc.active).toHaveLength(0);
      clock.advance(1);
      expect(doc.active.map((r) => r.type)).toEqual(['click', 'contextmenu']);
      expect(textarea.active.map((r) => r.type)).toEqual(['blur']);
      fire(type === 'blur' ? textarea : doc, type);
      // No longer a target of the pointer; the next frame moves it (anchorTextarea)
      expect(textarea.style).toMatchObject({ pointerEvents: 'none', zIndex: '-10' });
      expect(textarea.value).toBe('');
      expect(doc.active).toHaveLength(0);
      expect(textarea.active).toHaveLength(0);
    },
  );

  test('dispose() cancels the wait, then the close listeners; again does nothing (ADR 065)', () => {
    const { textarea, doc, clock, menu: m } = menu();
    m.show({ clientX: 1, clientY: 1 }, '');
    m.dispose();
    clock.advance(CONTEXT_MENU_RESET_DELAY_MS);
    expect([doc.added.length, clock.pending.timers]).toEqual([0, 0]);
    m.show({ clientX: 1, clientY: 1 }, '');
    clock.advance(CONTEXT_MENU_RESET_DELAY_MS);
    expect(doc.active).toHaveLength(2);
    m.dispose();
    m.dispose();
    for (const target of [doc, textarea]) {
      expect(target.active).toEqual([]);
      expect(new Set(target.removed)).toEqual(new Set(target.added));
    }
  });

  // A menu closed with Escape or by choosing Copy fires none of the three events
  test('a second right-click keeps its text: the first menu listens no more', () => {
    const { textarea, doc, clock, menu: m } = menu();
    m.show({ clientX: 1, clientY: 1 }, 'first');
    clock.advance(CONTEXT_MENU_RESET_DELAY_MS);
    m.show({ clientX: 2, clientY: 2 }, 'second');
    // The contextmenu event that opens the second menu reaches the document after that
    fire(doc, 'contextmenu');
    expect(textarea.value).toBe('second');
    expect(textarea.style.pointerEvents).toBe('auto');
    clock.advance(CONTEXT_MENU_RESET_DELAY_MS);
    expect(doc.active).toHaveLength(2);
  });

  test('a menu that closed is forgotten: dispose() removes nothing more', () => {
    const { textarea, doc, clock, menu: m } = menu();
    m.show({ clientX: 1, clientY: 1 }, '');
    clock.advance(CONTEXT_MENU_RESET_DELAY_MS);
    fire(doc, 'click');
    const removed = doc.removed.length + textarea.removed.length;
    m.dispose();
    expect(doc.removed.length + textarea.removed.length).toBe(removed);
  });

  test('waits on the global setTimeout by default', async () => {
    const textarea = new FakeTextarea();
    const doc = new RecordingTarget('document');
    new ContextMenuTextarea(textarea.element, doc as unknown as Document).show(
      { clientX: 1, clientY: 1 },
      '',
    );
    await Bun.sleep(CONTEXT_MENU_RESET_DELAY_MS + 10);
    expect(doc.active).toHaveLength(2);
  });
});
