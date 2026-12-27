// webtty (ADR 042, ADR 061, ADR 077), not from upstream.
// The key protocol reply check (util): the `WRITE_PTY` replies the binding drops, because
// webtty's input handler encodes keys with neither of these protocols.

// biome-ignore lint/suspicious/noControlCharactersInRegex: ESC starts every reply
const KEY_PROTOCOL_REPLY = /^\x1b\[(?:\?[0-9]+u|>4;[0-9]+m)$/;

/**
 * Whether one `WRITE_PTY` reply says a key protocol's state: the kitty keyboard flags
 * `ESC [ ? <flags> u` (to `CSI ? u`) or xterm's modifyOtherKeys `ESC [ > 4 ; <n> m` (to
 * `CSI ? 4 m`). No other reply has these shapes: DECRQM ends in `$y`, DA in `c`.
 */
export function isKeyProtocolReply(reply: Uint8Array): boolean {
  return reply.length < 32 && KEY_PROTOCOL_REPLY.test(new TextDecoder().decode(reply));
}
