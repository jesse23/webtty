// Derived from coder/ghostty-web lib/input-handler.ts (MIT, see LICENSE and PROVENANCE.md in terminal/).
// Text input from IMEs and mobile keyboards (object + util): the beforeinput text, the
// SentText that tells text a browser reports twice (a keydown and its beforeinput, a
// composition and its beforeinput) within 100 ms, and the composition text-node cleanup.

/** How long after one path sends text the same text on another path is an echo. */
export const ECHO_WINDOW_MS = 100;

/**
 * What a `beforeinput` sends, or null for one the terminal leaves alone (an empty
 * insert, and every input type not listed). Paste is not here: webtty's capture
 * listener takes every paste first (ADR 037), and a cancelled paste fires no
 * insertFromPaste. (webtty)
 */
export function beforeInputText(inputType: string, data: string): string | null {
  switch (inputType) {
    case 'insertText':
    case 'insertReplacementText':
      return data.length > 0 ? data.replace(/\n/g, '\r') : null;
    case 'insertLineBreak':
    case 'insertParagraph':
      return '\r';
    case 'deleteContentBackward':
      return '\x7F';
    case 'deleteContentForward':
      return '\x1B[3~';
    default:
      return null;
  }
}

/**
 * The text one input path (keydown, composition or beforeinput) last sent, so that another
 * path's report of the same text within ECHO_WINDOW_MS is known as an echo and dropped.
 */
export class SentText {
  private text: string | null = null;
  private time = 0;

  constructor(private readonly now: () => number) {}

  /** The path sent `text`. */
  record(text: string): void {
    this.text = text;
    this.time = this.now();
  }

  forget(): void {
    this.text = null;
  }

  /** Whether `text` repeats the text the path sent, which is forgotten if so. */
  isRepeatedBy(text: string): boolean {
    const echo = text === this.text && this.now() - this.time < ECHO_WINDOW_MS;
    if (echo) this.forget();
    return echo;
  }
}

/**
 * Removes the text nodes a browser may insert into a contenteditable container when a
 * composition ends, so the text does not show twice.
 */
export function removeCompositionText(container: Node): void {
  for (const node of [...container.childNodes]) {
    if (node.nodeType === node.TEXT_NODE) node.remove();
  }
}
