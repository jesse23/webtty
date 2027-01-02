import { afterEach, describe, expect, test } from 'bun:test';
import { createDomWindow, type DomWindow } from '../../../test-support/dom-window';
import { ManualClock } from '../../../test-support/manual-clock';
import {
  beforeInputText,
  ECHO_WINDOW_MS,
  removeCompositionText,
  SentText,
} from '../../terminal/input/text-input';

// IME and mobile-keyboard text: the beforeinput text, the 100 ms window of an echo and
// the composition text-node cleanup (ADR 061).

describe('beforeInputText', () => {
  test.each([
    ['insertText', 'abc', 'abc'],
    ['insertText', 'a\nb\n', 'a\rb\r'],
    ['insertReplacementText', 'word', 'word'],
    ['insertText', '', null],
    ['insertReplacementText', '', null],
    ['insertLineBreak', '', '\r'],
    ['insertParagraph', 'ignored', '\r'],
    ['deleteContentBackward', '', '\x7F'],
    ['deleteContentForward', '', '\x1B[3~'],
    // Paste is webtty's capture listener's (ADR 037)
    ['insertFromPaste', 'a\nb', null],
    ['insertCompositionText', 'あ', null],
    ['deleteWordBackward', '', null],
  ])('%s %p sends %p', (inputType, data, expected) => {
    expect(beforeInputText(inputType, data)).toBe(expected);
  });
});

describe('SentText', () => {
  function sent() {
    const clock = new ManualClock();
    return { clock, text: new SentText(clock.now) };
  }

  test('the window is 100 ms', () => {
    expect(ECHO_WINDOW_MS).toBe(100);
  });

  test('the same text within 100 ms repeats it, once', () => {
    const { clock, text } = sent();
    expect(text.isRepeatedBy('日本')).toBe(false);
    text.record('日本');
    clock.advance(99);
    expect(text.isRepeatedBy('日本')).toBe(true);
    expect(text.isRepeatedBy('日本')).toBe(false);
  });

  test('other text does not, and leaves it remembered', () => {
    const { text } = sent();
    text.record('日本');
    expect(text.isRepeatedBy('日')).toBe(false);
    expect(text.isRepeatedBy('日本')).toBe(true);
  });

  test('at 100 ms the same text is new input', () => {
    const { clock, text } = sent();
    text.record('a');
    clock.advance(ECHO_WINDOW_MS);
    expect(text.isRepeatedBy('a')).toBe(false);
  });

  test('forgotten text is not repeated', () => {
    const { text } = sent();
    text.record('a');
    text.forget();
    expect(text.isRepeatedBy('a')).toBe(false);
  });
});

describe('removeCompositionText', () => {
  let dom: DomWindow;
  afterEach(() => dom.close());

  test('removes the text nodes and keeps the elements', () => {
    dom = createDomWindow();
    const container = dom.document.createElement('div');
    const canvas = dom.document.createElement('canvas');
    container.append('日', canvas, '本', '語');
    removeCompositionText(container);
    expect([...container.childNodes]).toEqual([canvas]);
  });

  test('leaves an empty container alone', () => {
    dom = createDomWindow();
    const container = dom.document.createElement('div');
    removeCompositionText(container);
    expect(container.childNodes.length).toBe(0);
  });
});
