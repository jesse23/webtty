import { describe, expect, test } from 'bun:test';
import { loadEngine } from '../../test-support/wasm';

const terminal = async (config = {}) => (await loadEngine()).createTerminal(20, 5, config);

describe('the Blood effects', () => {
  test('keep replies in order until they are read', async () => {
    const term = await terminal();
    term.write('\x1b[5n');
    term.write('\x1b[6n');
    expect(term.hasResponse()).toBe(true);
    expect(term.readResponse()).toBe('\x1b[0n\x1b[1;1R');
    expect(term.hasResponse()).toBe(false);
    expect(term.readResponse()).toBeNull();
  });

  test('say nothing of a colour scheme that is not set', async () => {
    const term = await terminal();
    term.write('\x1b[?996n');
    expect(term.readResponse()).toBeNull();
    term.setColorScheme('light');
    term.write('\x1b[?996n');
    expect(term.readResponse()).toBe('\x1b[?997;2n');
  });

  test('report a change of the scheme to a program that asked for it', async () => {
    const term = await terminal({ colorScheme: 'dark' });
    term.write('\x1b[?2031h');
    term.readResponse();
    term.setColorScheme('light');
    expect(term.readResponse()).toBe('\x1b[?997;2n');
  });

  test('do not name another terminal, but tell of true colour', async () => {
    const term = await terminal();
    term.write('\x1bP+q544e\x1b\\');
    expect(term.readResponse()).toBeNull();
    term.write('\x1bP+q524742\x1b\\');
    expect(term.readResponse()).toContain('1+r524742=');
  });

  test('hold bell, title, clipboard and notifications of several writes', async () => {
    const term = await terminal();
    term.write('\x07\x1b]2;one\x07');
    term.write('\x1b]2;two\x07\x1b]52;c;aGk=\x07\x1b]777;notify;T;B\x07\x1b]9;done\x07');
    expect(term.readEffects()).toEqual({
      bell: true,
      title: 'two',
      clipboard: 'hi',
      notifications: [
        { title: 'T', body: 'B' },
        { title: '', body: 'done' },
      ],
    });
    expect(term.readEffects()).toEqual({
      bell: false,
      title: null,
      clipboard: null,
      notifications: [],
    });
  });

  test('drop clipboard writes and notifications that are switched off', async () => {
    const term = await terminal({ clipboardWrite: false, desktopNotifications: false });
    term.write('\x1b]52;c;aGk=\x07\x1b]9;done\x07\x1b]1337;Copy=:aGk=\x07');
    expect(term.readEffects()).toMatchObject({ clipboard: null, notifications: [] });
  });

  test('take a clipboard text of several megabytes', async () => {
    const term = await terminal();
    const text = 'x'.repeat(3_000_000);
    term.write(`\x1b]52;c;${btoa(text)}\x07`);
    expect(term.readEffects().clipboard?.length).toBe(text.length);
  });
});
