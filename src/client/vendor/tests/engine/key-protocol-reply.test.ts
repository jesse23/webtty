import { describe, expect, test } from 'bun:test';
import { correctModeReply, isKeyProtocolReply } from '../../ghostty-web/engine/key-protocol-reply';
import { loadGhostty } from '../support/wasm';

// The WRITE_PTY replies the binding drops: the kitty keyboard flags (ADR 042) and the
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
  const term = (await loadGhostty()).createTerminal(80, 24);
  term.write('\x1b[>4;2m\x1b[?4m\x1bP$q>4m\x1b\\\x1b[?u\x1b[?9001h\x1b[?9001$p');
  let sent = '';
  for (let reply = term.readResponse(); reply; reply = term.readResponse()) sent += reply;
  term.free();
  expect(sent).toBe('\x1b[?9001;0$y');
});
