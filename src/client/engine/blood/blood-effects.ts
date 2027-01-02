// webtty (ADR 079), not from upstream.
// The Blood engine's replies and effects (object): what the output asked for, taken from the
// wasm after each write and kept until the terminal reads it.

import type { DesktopNotification, EngineTerminalConfig, TerminalEffects } from '../engine-types';
import { fromBase64 } from './blood-base64';
import { KittyClipboard, parsePacket } from './blood-clipboard';
import type { BloodContext } from './blood-context';

/** The records of `vtw_events`: a kind, a length of 4 bytes, the bytes. */
const HEADER = 5;
enum Kind {
  REPLY = 1,
  BELL,
  TITLE,
  CLIPBOARD,
  NOTIFICATION,
  COLORS,
  KITTY_CLIPBOARD,
}

/** The answer to `CSI ? 996 n`, which is also the report of a change. */
// biome-ignore lint/suspicious/noControlCharactersInRegex: ESC starts every reply
const SCHEME_REPLY = /^\x1b\[\?997;/;

/** The answer to XTGETTCAP for the name: pkg/vt says `xterm-ghostty`, Ghostty says nothing. */
// biome-ignore lint/suspicious/noControlCharactersInRegex: ESC starts every reply
const NAME_REPLY = /\x1bP1\+r544E=[0-9A-F]*\x1b\\/g;

/**
 * The answers to APC (Kitty images and glyphs) and OSC 7501 (program status): they say that
 * the terminal shows these. webtty draws images itself and not the others.
 */
// biome-ignore lint/suspicious/noControlCharactersInRegex: ESC starts every reply
const CLAIM_REPLY = /^\x1b(?:_|\]7501;)/;

/**
 * The reply that says a key protocol's state, which is dropped: webtty's input handler encodes
 * keys with none of these protocols.
 */
// biome-ignore lint/suspicious/noControlCharactersInRegex: ESC starts every reply
const KEY_PROTOCOL_REPLY = /^\x1b(?:\[(?:\?[0-9]+u|>4;[0-9]+m)|P1\$r>4;[0-9]+m\x1b\\)$/;

/** The DECRQM reply for win32-input-mode (9001), whatever state it gives. */
// biome-ignore lint/suspicious/noControlCharactersInRegex: ESC starts every reply
const WIN32_INPUT_REPLY = /^\x1b\[\?9001;[0-9]\$y$/;
const WIN32_INPUT_UNKNOWN = '\x1b[?9001;0$y';

/** The most bytes of a title, as in Ghostty. */
const MAX_TITLE = 1024;

/** A reply without the terminal's name; one reply can answer several XTGETTCAP names. */
function withoutName(data: Uint8Array, reply: string): Uint8Array {
  const rest = reply.replace(NAME_REPLY, '');
  return rest === reply ? data : new TextEncoder().encode(rest);
}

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

const nothing = (): TerminalEffects => ({
  bell: false,
  title: null,
  clipboard: null,
  notifications: [] as DesktopNotification[],
});

/** Replies, bell, title, clipboard writes and notifications since the last read. */
export class BloodEffects {
  /** Whether the terminal has a colour scheme to tell of; pkg/vt always has one. */
  reportScheme = false;
  private replies: Uint8Array[] = [];
  private effects = nothing();
  private readonly kittyClipboard = new KittyClipboard();
  private readonly decoder = new TextDecoder();

  constructor(
    private readonly ctx: BloodContext,
    private readonly config: Pick<EngineTerminalConfig, 'clipboardWrite' | 'desktopNotifications'>,
    private readonly recolored: () => void,
  ) {}

  /** Takes what the wasm has gathered. */
  drain(): void {
    const all = this.ctx.take(this.ctx.call('vtw_events'));
    const view = new DataView(all.buffer);
    for (let at = 0; at < all.length; ) {
      const end = at + HEADER + view.getUint32(at + 1, true);
      this.take(all[at], all.subarray(at + HEADER, end));
      at = end;
    }
  }

  private take(kind: Kind, data: Uint8Array): void {
    const { effects, config } = this;
    const text = () => this.decoder.decode(data);
    switch (kind) {
      case Kind.REPLY:
        if (!this.isUnasked(text()) && !isKeyProtocolReply(data)) {
          this.reply(correctModeReply(withoutName(data, text())));
        }
        break;
      case Kind.BELL:
        effects.bell = true;
        break;
      case Kind.TITLE:
        effects.title = this.decoder.decode(data.subarray(0, MAX_TITLE));
        break;
      case Kind.CLIPBOARD: {
        const bytes = config.clipboardWrite === false ? null : fromBase64(text());
        if (bytes) effects.clipboard = this.decoder.decode(bytes);
        break;
      }
      case Kind.KITTY_CLIPBOARD: {
        const outcome = this.kittyClipboard.take(
          parsePacket(text()),
          config.clipboardWrite !== false,
        );
        if (outcome.reply) this.reply(new TextEncoder().encode(outcome.reply));
        if (outcome.text !== undefined) effects.clipboard = outcome.text;
        break;
      }
      case Kind.NOTIFICATION: {
        if (config.desktopNotifications === false) break;
        const [title, body] = text().split('\0');
        effects.notifications.push({ title, body });
        break;
      }
      case Kind.COLORS:
        this.recolored();
    }
  }

  /** Whether a reply is one Ghostty does not give: a scheme that is not set, or a false claim. */
  private isUnasked(reply: string): boolean {
    return CLAIM_REPLY.test(reply) || (!this.reportScheme && SCHEME_REPLY.test(reply));
  }

  /** Queues bytes for the program. */
  reply(bytes: Uint8Array): void {
    if (bytes.length > 0) this.replies.push(bytes);
  }

  hasResponse(): boolean {
    return this.replies.length > 0;
  }

  readResponse(): string | null {
    if (this.replies.length === 0) return null;
    const all = this.replies.map((reply) => this.decoder.decode(reply)).join('');
    this.replies = [];
    return all;
  }

  readEffects(): TerminalEffects {
    const { effects } = this;
    this.effects = nothing();
    return effects;
  }
}
