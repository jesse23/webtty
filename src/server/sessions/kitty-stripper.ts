// Takes kitty graphics commands (`ESC _ G ... ESC \`) out of the output a session stores, so
// image data does not push text out of the scrollback (object, pure, ADR 072). Live output
// does not go through it. It ends a command where the client's ApcSplitter does (ADR 032).
import { ImageMoves } from './image-moves';

const ESC = '\x1b';
const APC = '\x1b_';
const CAN = '\x18';
const SUB = '\x1a';

/**
 * Characters after which an unterminated command stops hiding output: the size at which the
 * client refuses a command (`MAX_APC_BYTES` in its apc-splitter.ts; a test pins the two).
 */
export const MAX_COMMAND = 64 * 1024 * 1024;

/** How much of a command is kept to read: the control keys and the start of the payload. */
const HEAD = 512;

/** What ends a command: ST (`ESC \`), any other ESC, or CAN / SUB. */
// biome-ignore lint/suspicious/noControlCharactersInRegex: ESC, CAN and SUB end a control string
const STOP = /[\x1b\x18\x1a]/g;

/** What ends one that is over the limit: any control character, a line break included. */
// biome-ignore lint/suspicious/noControlCharactersInRegex: base64 has no control characters
const STOP_OVER_LIMIT = /[\x00-\x1f]/g;

/** Follows one session's output and returns the part of it to store; one per session. */
export class KittyStripper {
  private readonly moves = new ImageMoves();
  /** The end of the last chunk, `ESC` or `ESC _`, until the next one says what it starts. */
  private held = '';
  /** Whether the output is inside a kitty graphics command. */
  private inside = false;
  private head = '';
  private size = 0;

  /** @param maxCommand - Size limit of one command (tests pass a small one). */
  constructor(private readonly maxCommand = MAX_COMMAND) {}

  /**
   * What a client that joins now is sent after the stored output, so that the live output
   * that follows continues it: the held start of a sequence, or, inside a graphics command,
   * the opening of an APC that is not a graphics one. The client then drops the rest of the
   * payload up to its terminator, instead of printing it.
   */
  get joinSuffix(): string {
    return (this.inside ? `${APC}X` : '') + this.held;
  }

  /** Reads one chunk of output, in order, and returns what to store of it. */
  strip(data: string): string {
    // Hot path: nothing open, no APC starts here and none can start at the end.
    if (!this.inside && !this.held && !data.includes(APC) && !data.endsWith(ESC)) return data;
    const text = this.held + data;
    this.held = '';
    let out = '';
    let i = 0;
    while (i < text.length) {
      if (this.inside) {
        i = this.skipBody(text, i);
        if (this.inside) break;
        if (text.startsWith(`${ESC}\\`, i)) {
          out += this.moves.read(this.head, this.size > this.maxCommand);
          i += 2;
        } else if (text[i] === CAN || text[i] === SUB) {
          i++;
        }
        continue;
      }
      const start = text.indexOf(APC, i);
      if (start < 0 || start + 2 === text.length) {
        const end = start >= 0 ? start : text.length - (text.endsWith(ESC) ? 1 : 0);
        this.held = text.slice(end);
        return out + text.slice(i, end);
      }
      this.inside = text[start + 2] === 'G';
      this.head = '';
      this.size = 0;
      out += text.slice(i, this.inside ? start : start + 2);
      i = start + 2;
    }
    return out;
  }

  /**
   * Skips the command's body from `from`, keeping the start of it. Returns where it ends and
   * leaves the command, or stays inside if `text` does not say yet.
   */
  private skipBody(text: string, from: number): number {
    const pattern = this.size > this.maxCommand ? STOP_OVER_LIMIT : STOP;
    pattern.lastIndex = from;
    const end = pattern.exec(text)?.index ?? text.length;
    if (this.head.length < HEAD) {
      this.head += text.slice(from, Math.min(end, from + HEAD - this.head.length));
    }
    this.size += end - from;
    // An ESC at the end of the chunk may be the first half of ST.
    if (end === text.length - 1 && text[end] === ESC) this.held = ESC;
    else this.inside = end === text.length;
    return end;
  }
}
