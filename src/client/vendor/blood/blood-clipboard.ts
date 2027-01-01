// webtty (ADR 079), not from upstream.
// Kitty's clipboard protocol, OSC 5522 (object): a write is announced, sent in pieces and
// ended, each in a sequence of its own. Only writes of text are taken, and reads are refused.
// An answer is typed at the prompt when no program reads it, so it holds fixed words and the
// sender's id, filtered and cut by Ghostty's rule
// (`src/terminal/kitty/clipboard_command.zig`), and never other text from the output.

import { textFromBase64 } from './blood-base64';
import { ClipboardWrite, MAX_MIME } from './blood-clipboard-write';

/** One OSC 5522 sequence as the engine reports it. */
export interface ClipboardPacket {
  type: string;
  metadata: Map<string, string>;
  payload: string;
  terminator: string;
}

/** What a packet leads to: an answer for the program, and text for the clipboard. */
export interface ClipboardOutcome {
  reply?: string;
  text?: string;
}

/** The most characters of an id. */
const MAX_ID = 512;
/** The most bytes of the sender's name for itself, and of a password. */
const MAX_NAME = 256;
const MAX_PASSWORD = 128;

/**
 * The engine's word for a packet it had to drop. The write then fails; Ghostty would end it
 * with DONE, without that part.
 */
const LOST = 'lost';

const BEL = '\x07';
const ST = '\x1b\\';

/** The id with only the characters the protocol allows. */
function safeId(id = ''): string {
  return id.replace(/[^a-zA-Z0-9\-_+.]/g, '').slice(0, MAX_ID);
}

/** Whether base64 decodes to UTF-8 text; null if it decodes to more than `max` bytes. */
function isText(base64: string, max: number): boolean | null {
  if (base64.length > Math.ceil(max / 3) * 4) return null;
  const text = textFromBase64(base64);
  if (text === null) return false;
  return new TextEncoder().encode(text).length > max ? null : true;
}

/** Whether the texts in the metadata are valid. A password that is too long counts as none. */
function isValid(metadata: Map<string, string>): boolean {
  return (
    isText(metadata.get('mime') ?? '', MAX_MIME) === true &&
    isText(metadata.get('pw') ?? '', MAX_PASSWORD) !== false &&
    isText(metadata.get('name') ?? '', MAX_NAME) === true
  );
}

/** A packet from the engine's record: type, metadata, payload and terminator, each ended by NUL. */
export function parsePacket(record: string): ClipboardPacket {
  const [type, pairs, payload, terminator] = record.split('\0');
  const metadata = new Map<string, string>();
  for (const pair of pairs.split(':')) {
    const at = pair.indexOf('=');
    if (at > 0) metadata.set(pair.slice(0, at), pair.slice(at + 1));
  }
  return { type, metadata, payload, terminator: terminator === BEL ? BEL : ST };
}

/** Takes the packets of reads and writes. */
export class KittyClipboard {
  private write: ClipboardWrite | null = null;

  /** Takes one packet. `allowed` is the `clipboardWrite` option. */
  take(packet: ClipboardPacket, allowed: boolean): ClipboardOutcome {
    const { type, metadata, payload } = packet;
    const valid = isValid(metadata);
    const id = safeId(metadata.get('id'));
    const answer = (kind: 'read' | 'write', status: string, to: string) => ({
      reply: `\x1b]5522;type=${kind}:status=${status}${to && `:id=${to}`}${packet.terminator}`,
    });
    if (type === 'read') {
      return valid && textFromBase64(payload) !== null ? answer('read', 'EPERM', id) : {};
    }
    if (type === 'write') {
      if (!valid) return {};
      this.write = allowed ? new ClipboardWrite(id, metadata.get('loc') === 'primary') : null;
      return allowed ? {} : answer('write', 'ENOSYS', id);
    }
    const { write } = this;
    if (!write || (type !== 'wdata' && type !== 'walias' && type !== LOST)) return {};
    const finish = (status: string) => {
      this.write = null;
      return answer('write', status, write.id);
    };
    if (type === LOST) return finish('EFBIG');
    if (!valid) return finish('EINVAL');
    const mime = textFromBase64(metadata.get('mime') ?? '') ?? '';
    if (type === 'wdata' && mime === '') {
      const end = write.end();
      if (typeof end === 'string') return finish(end);
      if (write.primary || end.text === null) return finish('ENOSYS');
      return { ...finish('DONE'), text: end.text };
    }
    if (mime === '') return finish('EINVAL');
    const error = type === 'wdata' ? write.add(mime, payload) : write.alias(mime, payload);
    return error ? finish(error) : {};
  }
}
