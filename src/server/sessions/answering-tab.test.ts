import { describe, expect, test } from 'bun:test';
import { AnsweringTab } from './answering-tab';

function fixture() {
  const sent: string[] = [];
  const tabs = new AnsweringTab<string>((tab, data) => sent.push(`${tab} ${JSON.stringify(data)}`));
  /** Which of a and b are sent a query. */
  const asked = () => ['a', 'b'].filter((tab) => tabs.view(tab, 'x\x1b[6n') === 'x\x1b[6n');
  return { tabs, sent, asked };
}

describe('AnsweringTab', () => {
  test('the tab that joined last answers, then the one used last', () => {
    const { tabs, asked } = fixture();
    expect(tabs.present).toBe(false);
    tabs.add('a');
    tabs.add('b');
    expect(asked()).toEqual(['b']);
    tabs.used('a');
    expect(asked()).toEqual(['a']);
    tabs.used('a');
    expect(asked()).toEqual(['a']);
  });

  test('when it closes, the one used before it takes over', () => {
    const { tabs, asked } = fixture();
    for (const tab of ['a', 'b', 'c']) tabs.add(tab);
    tabs.used('a');
    tabs.remove('b');
    tabs.remove('a');
    expect(tabs.view('c', '\x1b[6n')).toBe('\x1b[6n');
    tabs.remove('c');
    expect(tabs.present).toBe(false);
    expect(asked()).toEqual(['a', 'b']);
  });

  test('a tab that takes over in the middle of a query is sent its start', () => {
    const { tabs, sent } = fixture();
    tabs.add('a');
    tabs.add('b');
    expect(tabs.view('a', 'text\x1b[')).toBe('text');
    tabs.used('a');
    expect(sent).toEqual(['a "\\u001b["']);
    expect(tabs.view('a', '6n')).toBe('6n');
  });

  test('a client that is not a tab gets the output as it is, and does not answer', () => {
    const { tabs } = fixture();
    tabs.used('script');
    expect(tabs.present).toBe(false);
    expect(tabs.view('script', '\x1b[6n')).toBe('\x1b[6n');
  });
});
