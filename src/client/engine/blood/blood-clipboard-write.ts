// webtty (ADR 079), not from upstream.
// One clipboard write of OSC 5522 (object): its pieces until it ends, by the rules and with
// the limits of Ghostty's `WriteState` (`src/terminal/kitty/clipboard_write.zig`).

import { fromStrictBase64, textFromBase64 } from './blood-base64';

/** Ghostty's limits: the decoded bytes of a write, its types and its aliases. */
const MAX_BYTES = 64 * 1024 * 1024;
const MAX_TYPES = 64;
const MAX_ALIASES = 64;
/** The most bytes of a MIME name. */
export const MAX_MIME = 256;

/** The MIME names Ghostty treats as plain text. */
const TEXT_MIMES = new Set([
  'text/plain',
  'text/plain;charset=utf-8',
  'UTF8_STRING',
  'TEXT',
  'STRING',
]);

/**
 * Whether a clipboard MIME type names plain text: Ghostty's `isTextMime` list
 * (`src/terminal/clipboard.zig`), the names text goes by on every platform. (webtty,
 * ADR 052)
 */
export function isTextMime(mime: string): boolean {
  return TEXT_MIMES.has(mime);
}

/** Why a write ends early. */
export type WriteError = 'EINVAL' | 'EFBIG';

/** Base64 that waits for the rest of its group of four. */
const OPEN_GROUP = /^[A-Za-z0-9+/]{0,2}$|^[A-Za-z0-9+/]{2}[A-Za-z0-9+/=]$/;

/** Where the data of a MIME type is in the write's bytes. */
interface Region {
  start: number;
  end: number;
}

export class ClipboardWrite {
  private bytes = new Uint8Array(0);
  private used = 0;
  private readonly regions = new Map<string, Region>();
  private readonly aliases = new Map<string, string>();
  private current: string | null = null;
  /** The start of a base64 group whose rest comes with the next piece. */
  private open = '';

  /** `id` is the filtered id that the answers repeat. */
  constructor(
    readonly id: string,
    readonly primary: boolean,
  ) {}

  /** Adds a piece of the data of `mime`. */
  add(mime: string, payload: string): WriteError | null {
    if (mime !== this.current) {
      if (this.open !== '') return 'EINVAL';
      // Types over the limit are left out, as Ghostty does
      const known = this.regions.has(mime) || this.regions.size < MAX_TYPES;
      this.current = known ? mime : null;
      if (!known) return null;
      // A type that comes back starts again
      this.regions.set(mime, { start: this.used, end: this.used });
    }
    const all = this.open + payload;
    const whole = all.length - (all.length % 4);
    const data = fromStrictBase64(all.slice(0, whole));
    const rest = all.slice(whole);
    const padded = all[whole - 1] === '=';
    if (data === null || !OPEN_GROUP.test(rest) || (padded && rest !== '')) return 'EINVAL';
    if (data.length > MAX_BYTES - this.used) return 'EFBIG';
    this.open = rest;
    this.append(data);
    (this.regions.get(mime) as Region).end = this.used;
    return null;
  }

  /** Adds other names for `mime`: base64 of names with white space between them. */
  alias(mime: string, payload: string): WriteError | null {
    const names = textFromBase64(payload);
    if (names === null) return 'EINVAL';
    for (const name of names.split(/[ \t\n\v\f\r]+/)) {
      if (name === '' || new TextEncoder().encode(name).length > MAX_MIME) continue;
      if (!this.aliases.has(name) && this.aliases.size >= MAX_ALIASES) break;
      this.aliases.set(name, mime);
    }
    return null;
  }

  /** The first text in the write; '' for a write of nothing, which clears; null for no text. */
  end(): { text: string | null } | WriteError {
    if (this.open !== '') return 'EINVAL';
    const { regions } = this;
    for (const [name, target] of this.aliases) {
      const region = regions.get(target);
      if (region) regions.set(name, region);
    }
    if (regions.size === 0) return { text: '' };
    for (const [mime, { start, end }] of regions) {
      if (isTextMime(mime)) {
        return { text: new TextDecoder().decode(this.bytes.subarray(start, end)) };
      }
    }
    return { text: null };
  }

  private append(data: Uint8Array): void {
    const size = this.used + data.length;
    if (size > this.bytes.length) {
      const larger = new Uint8Array(Math.min(Math.max(size, this.bytes.length * 2), MAX_BYTES));
      larger.set(this.bytes.subarray(0, this.used));
      this.bytes = larger;
    }
    this.bytes.set(data, this.used);
    this.used = size;
  }
}
