// webtty (ADR 042, ADR 061, ADR 077), not from upstream.
// The key protocol replies (util): the `WRITE_PTY` replies the binding drops or corrects,
// because webtty's input handler encodes keys with none of these protocols.

// biome-ignore lint/suspicious/noControlCharactersInRegex: ESC starts every reply
const KEY_PROTOCOL_REPLY = /^\x1b(?:\[(?:\?[0-9]+u|>4;[0-9]+m)|P1\$r>4;[0-9]+m\x1b\\)$/;

/** The DECRQM reply for win32-input-mode (9001), whatever state it gives. */
// biome-ignore lint/suspicious/noControlCharactersInRegex: ESC starts every reply
const WIN32_INPUT_REPLY = /^\x1b\[\?9001;[0-9]\$y$/;
const WIN32_INPUT_UNKNOWN = '\x1b[?9001;0$y';

/**
 * Whether one `WRITE_PTY` reply says a key protocol's state: the kitty keyboard flags
 * `ESC [ ? <flags> u` (to `CSI ? u`) or xterm's modifyOtherKeys `ESC [ > 4 ; <n> m` (to
 * `CSI ? 4 m`), also as the DECRQSS reply `ESC P 1 $ r > 4 ; <n> m ST`. No other reply has these shapes: DECRQM ends in `$y`, DA in `c`.
 */
export function isKeyProtocolReply(reply: Uint8Array): boolean {
  return reply.length < 32 && KEY_PROTOCOL_REPLY.test(new TextDecoder().decode(reply));
}

/**
 * The reply to send for `reply`: itself, but win32-input-mode is a mode webtty does not
 * know (`0`), as the engine would report it on and then no such keys would come.
 */
export function correctModeReply(reply: Uint8Array): Uint8Array {
  if (reply.length !== WIN32_INPUT_UNKNOWN.length) return reply;
  return WIN32_INPUT_REPLY.test(new TextDecoder().decode(reply))
    ? new TextEncoder().encode(WIN32_INPUT_UNKNOWN)
    : reply;
}
