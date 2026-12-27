// Keeps the cursor movement of an image whose data is not stored (object, pure, ADR 072).
// An image shown with C=0, the default, moves the cursor past itself, and a program can draw
// text beside it with relative moves. Only the client knows its cell size, so what is stored
// is a short graphics command that makes the client do the same move and draws nothing.

/** Pixels over which the client refuses an image, and so does not move (its kitty-limits.ts). */
const MAX_PIXELS = 32 * 1024 * 1024;

/** Base64 characters that hold a PNG's first 24 bytes: the signature and the size. */
const PNG_HEAD = 32;
const PNG_START = Buffer.from('89504e470d0a1a0a0000000d49484452', 'hex');

interface Size {
  width: number;
  height: number;
}

type Keys = Map<string, string>;

/** Follows the graphics commands of one stream, in order. */
export class ImageMoves {
  /** The move of a transmission whose `m=1` chunks are still arriving. */
  private pending: string | null = null;

  /**
   * Reads one whole command.
   *
   * @param head - Its body from the `G` on: the control keys and the start of the payload.
   * @param tooBig - Whether it is over the client's size limit, which refuses it.
   * @returns What to store in its place: a command that only moves the cursor, or `''`.
   */
  read(head: string, tooBig = false): string {
    const semi = head.indexOf(';');
    const control = semi < 0 ? head.slice(1) : head.slice(1, semi);
    const keys: Keys = new Map();
    for (const pair of control.split(',')) {
      const eq = pair.indexOf('=');
      if (eq > 0) keys.set(pair.slice(0, eq), pair.slice(eq + 1));
    }
    // Only the first chunk carries the keys and the PNG header; the image is placed, and
    // the cursor moved, at the last one.
    const move = tooBig
      ? ''
      : (this.pending ?? moveCommand(keys, semi < 0 ? '' : head.slice(semi + 1)));
    const more = keys.get('m') === '1';
    this.pending = more ? move : null;
    return more ? '' : move;
  }
}

/**
 * The command that moves the cursor as `keys` does: a 1 x 1 image with the same source
 * rectangle and cells but no pixel data. The client places it, moves the cursor, then fails
 * to decode it and drops it; `q=2` keeps it from answering.
 */
function moveCommand(keys: Keys, payload: string): string {
  if (keys.get('a') !== 'T' || (keys.get('t') ?? 'd') !== 'd') return '';
  // C=1 asks for no move, and U=1 is a virtual placement, which never moves (ADR 075).
  if (num(keys, 'C') === 1 || num(keys, 'U') === 1) return '';
  const size = imageSize(keys, payload);
  if (!size || size.width * size.height > MAX_PIXELS) return '';
  const width = num(keys, 'w') || Math.max(1, size.width - num(keys, 'x'));
  const height = num(keys, 'h') || Math.max(1, size.height - num(keys, 'y'));
  const cells = ['c', 'r']
    .filter((key) => num(keys, key))
    .map((key) => `,${key}=${num(keys, key)}`);
  return `\x1b_Ga=T,q=2,f=24,s=1,v=1,w=${width},h=${height}${cells.join('')}\x1b\\`;
}

/** The image's size in pixels, or null if the client would refuse to place it. */
function imageSize(keys: Keys, payload: string): Size | null {
  const format = num(keys, 'f') || 32;
  if (format === 100) return keys.get('o') === 'z' ? null : pngSize(payload);
  if (format !== 24 && format !== 32) return null;
  const size = { width: num(keys, 's'), height: num(keys, 'v') };
  return size.width && size.height ? size : null;
}

function pngSize(payload: string): Size | null {
  const bytes = Buffer.from(payload.slice(0, PNG_HEAD), 'base64');
  if (bytes.length < 24 || !bytes.subarray(0, 16).equals(PNG_START)) return null;
  const size = { width: bytes.readUInt32BE(16), height: bytes.readUInt32BE(20) };
  return size.width && size.height ? size : null;
}

/** A key's value as a whole number, 0 if it is absent or anything else. */
function num(keys: Keys, key: string): number {
  const value = keys.get(key) ?? '';
  return /^\d{1,9}$/.test(value) ? Number(value) : 0;
}
