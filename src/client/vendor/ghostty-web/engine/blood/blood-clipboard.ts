// webtty (ADR 079), not from upstream.
// Kitty's clipboard protocol, OSC 5522 (object): a write is announced, sent in pieces and
// ended, each in a sequence of its own. Only writes of text are taken; the answers are
// Ghostty's.

import { isTextMime } from '../text-mime';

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

/** The most characters of base64 one write may hold. */
const MAX_WRITE = 8 * 1024 * 1024;

/** The bytes of base64, its padding optional; null if it is none. */
export function fromBase64(text: string): Uint8Array<ArrayBuffer> | null {
  try {
    return Uint8Array.from(atob(text), (char) => char.charCodeAt(0));
  } catch {
    return null;
  }
}

function decodeText(base64: string): string | null {
  const bytes = fromBase64(base64);
  return bytes && new TextDecoder().decode(bytes);
}

/** A packet from the engine's record: type, metadata, payload and terminator, each ended by NUL. */
export function parsePacket(record: string): ClipboardPacket {
  const [type, pairs, payload, terminator] = record.split('\0');
  const metadata = new Map<string, string>();
  for (const pair of pairs.split(':')) {
    const at = pair.indexOf('=');
    if (at > 0) metadata.set(pair.slice(0, at), pair.slice(at + 1));
  }
  return { type, metadata, payload, terminator };
}

interface Write {
  id: string | undefined;
  primary: boolean;
  /** The base64 received for each MIME type, in order. */
  data: Map<string, string>;
  size: number;
}

/** Gathers the packets of a write. */
export class KittyClipboard {
  private write: Write | null = null;

  /** Takes one packet. `allowed` is the `clipboardWrite` option. */
  take(packet: ClipboardPacket, allowed: boolean): ClipboardOutcome {
    const { type, metadata, payload } = packet;
    const answer = (kind: string, status: string, id = metadata.get('id')) => ({
      reply: `\x1b]5522;type=${kind}:status=${status}${id ? `:id=${id}` : ''}${packet.terminator}`,
    });
    if (type === 'read') return answer('read', 'EPERM');
    if (type === 'write') {
      this.write = null;
      if (!allowed) return answer('write', 'ENOSYS');
      const primary = metadata.get('loc') === 'primary';
      this.write = { id: metadata.get('id'), primary, data: new Map(), size: 0 };
      return {};
    }
    const write = this.write;
    if (type !== 'wdata' || !write) return {};
    const mime = metadata.get('mime');
    if (mime !== undefined) {
      const name = decodeText(mime);
      const bytes = fromBase64(payload);
      write.size += payload.length;
      if (name === null || bytes === null || write.size > MAX_WRITE) {
        this.write = null;
        return answer('write', name === null || bytes === null ? 'EINVAL' : 'EFBIG', write.id);
      }
      write.data.set(name, (write.data.get(name) ?? '') + latin1(bytes));
      return {};
    }
    this.write = null;
    const text = write.primary ? null : textOf(write.data);
    if (text === null) return answer('write', 'ENOSYS', write.id);
    return { ...answer('write', 'DONE', write.id), text };
  }
}

/** Bytes as a string of one character each, so that pieces may end inside a character. */
function latin1(bytes: Uint8Array): string {
  let out = '';
  for (const byte of bytes) out += String.fromCharCode(byte);
  return out;
}

/** The first text in a write; '' for a write of nothing, which clears; null for no text. */
function textOf(data: Map<string, string>): string | null {
  if (data.size === 0) return '';
  for (const [mime, bytes] of data) {
    if (!isTextMime(mime)) continue;
    return new TextDecoder().decode(Uint8Array.from(bytes, (char) => char.charCodeAt(0)));
  }
  return null;
}
