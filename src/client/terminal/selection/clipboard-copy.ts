// Derived from coder/ghostty-web lib/selection-manager.ts (MIT, see LICENSE and PROVENANCE.md in terminal/).
// Copying selected text (util): with the clipboard API, or with execCommand where the page
// has none or the browser refuses the write (ADR 061).

/**
 * Copies `text`. `clipboard` is `navigator.clipboard`, which a page over http has only on
 * localhost; without it, or when the write is refused, execCommand copies from the hidden
 * `textarea`. Call it in the input event: browsers write only then.
 */
export function copyText(
  text: string,
  textarea: HTMLTextAreaElement,
  clipboard: Pick<Clipboard, 'writeText'> | undefined,
): void {
  if (!clipboard) {
    copyWithExecCommand(text, textarea);
    return;
  }
  clipboard.writeText(text).catch((err) => {
    console.warn('Clipboard writeText failed, trying execCommand:', err);
    copyWithExecCommand(text, textarea);
  });
}

/**
 * Copies with the legacy execCommand: the text is selected in the hidden textarea, which is
 * never in sight (createInputTextarea), and focus goes back where it was.
 */
function copyWithExecCommand(text: string, textarea: HTMLTextAreaElement): void {
  const doc = textarea.ownerDocument;
  const focused = doc.activeElement as HTMLElement | null;
  try {
    textarea.value = text;
    textarea.focus();
    textarea.select();
    textarea.setSelectionRange(0, text.length);
    if (!doc.execCommand('copy')) console.warn('execCommand copy failed');
  } catch (err) {
    console.warn('execCommand copy threw:', err);
  }
  focused?.focus();
}
