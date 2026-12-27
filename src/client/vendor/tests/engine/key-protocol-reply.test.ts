import { describe, expect, test } from 'bun:test';
import { isKeyProtocolReply } from '../../ghostty-web/engine/key-protocol-reply';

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
