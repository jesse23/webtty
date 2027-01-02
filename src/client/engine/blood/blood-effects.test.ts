import { describe, expect, test } from 'bun:test';
import { loadEngine } from '../../test-support/wasm';
import { correctModeReply, isKeyProtocolReply } from './blood-effects';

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

// The WRITE_PTY replies the engine drops: the kitty keyboard flags (ADR 042) and the
// modifyOtherKeys state (ADR 077).

const bytes = (s: string) => new TextEncoder().encode(s);

describe('isKeyProtocolReply', () => {
  test.each([
    ['ESC [ ? 0 u', '\x1b[?0u', true],
    ['ESC [ ? 31 u', '\x1b[?31u', true],
    ['no flags', '\x1b[?u', false],
    ['ESC [ > 4 ; 1 m', '\x1b[>4;1m', true],
    ['ESC [ > 4 ; 2 m', '\x1b[>4;2m', true],
    ['DECRQSS, modifyOtherKeys', '\x1bP1$r>4;1m\x1b\\', true],
    ['DECRQSS, SGR', '\x1bP1$r0m\x1b\\', false],
    ['another key option', '\x1b[>1;2m', false],
    ['a reply after it', '\x1b[>4;1m\x1b[0n', false],
    ['a long reply', `\x1b[?${'1'.repeat(40)}u`, false],
    ['DECRQM', '\x1b[?2004;2$y', false],
    ['DA', '\x1b[?62;22c', false],
    ['no ?', '\x1b[10u', false],
    ['not ESC', 'x[?1u', false],
    ['not CSI', '\x1bO?1u', false],
    ['a non-digit flag', '\x1b[?1;u', false],
  ])('%s', (_name, reply, dropped) => {
    expect(isKeyProtocolReply(bytes(reply))).toBe(dropped);
  });
});

describe('correctModeReply', () => {
  test.each([
    ['win32-input-mode, reset', '\x1b[?9001;2$y', '\x1b[?9001;0$y'],
    ['win32-input-mode, set', '\x1b[?9001;1$y', '\x1b[?9001;0$y'],
    ['another mode', '\x1b[?2004;2$y', '\x1b[?2004;2$y'],
    ['one of the same length', '\x1b[?1049;2$y', '\x1b[?1049;2$y'],
  ])('%s', (_name, reply, sent) => {
    expect(new TextDecoder().decode(correctModeReply(bytes(reply)))).toBe(sent);
  });
});

test('the engine says no key protocol is on that webtty does not encode (ADR 077)', async () => {
  const term = (await loadEngine()).createTerminal(80, 24);
  term.write('\x1b[>4;2m\x1b[?4m\x1bP$q>4m\x1b\\\x1b[?u\x1b[?9001h\x1b[?9001$p');
  let sent = '';
  for (let reply = term.readResponse(); reply; reply = term.readResponse()) sent += reply;
  term.free();
  expect(sent).toBe('\x1b[?9001;0$y');
});
