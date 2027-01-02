import { afterEach, beforeEach, describe, expect, spyOn, test } from 'bun:test';
import { copyText } from '../../terminal/selection/clipboard-copy';
import { FakeTextarea } from '../support/selection-fixture';

// The copy and its fallback from the clipboard API to execCommand.

interface Options {
  writeText?: 'ok' | 'rejects';
  execCommand?: 'ok' | 'fails' | 'throws';
  /** Whether something has focus before the copy. */
  focused?: boolean;
}

let log: string[];
let warn: ReturnType<typeof spyOn<Console, 'warn'>>;
beforeEach(() => {
  log = [];
  warn = spyOn(console, 'warn').mockImplementation((message) => void log.push(`warn ${message}`));
});
afterEach(() => warn.mockRestore());

/** Copies `text` with every call logged in order; without `writeText` there is no clipboard. */
async function copy(text: string, options: Options): Promise<FakeTextarea> {
  const textarea = new FakeTextarea({
    activeElement: options.focused ? { focus: () => log.push('refocus') } : null,
    execCommand: (command: string) => {
      log.push(`execCommand ${command} ${textarea.value}`);
      if (options.execCommand === 'throws') throw new Error('denied');
      return options.execCommand !== 'fails';
    },
  });
  const writeText = (written: string) => {
    log.push(`writeText ${written}`);
    return options.writeText === 'rejects' ? Promise.reject(new Error('no')) : Promise.resolve();
  };
  copyText(text, textarea.element, options.writeText ? { writeText } : undefined);
  // Lets a rejected write run its fallback
  await Bun.sleep(0);
  return textarea;
}

describe('copyText', () => {
  test('writes the text to the clipboard', async () => {
    await copy('hi', { writeText: 'ok' });
    expect(log).toEqual(['writeText hi']);
  });

  test('falls back to execCommand when the write is refused', async () => {
    await copy('hi', { writeText: 'rejects' });
    expect(log).toEqual([
      'writeText hi',
      'warn Clipboard writeText failed, trying execCommand:',
      'execCommand copy hi',
    ]);
  });

  test('without a clipboard, copies from the selected textarea and gives focus back', async () => {
    const textarea = await copy('text', { focused: true });
    expect(textarea.calls).toEqual(['focus', 'select', 'range 0-4']);
    expect(log).toEqual(['execCommand copy text', 'refocus']);
  });

  test('warns when execCommand fails or throws, still giving focus back', async () => {
    await copy('x', { execCommand: 'fails', focused: true });
    expect(log).toEqual(['execCommand copy x', 'warn execCommand copy failed', 'refocus']);
    log = [];
    await copy('x', { execCommand: 'throws', focused: true });
    expect(log).toEqual(['execCommand copy x', 'warn execCommand copy threw:', 'refocus']);
  });

  test('gives focus to nothing when nothing had it', async () => {
    await copy('x', { execCommand: 'throws' });
    expect(log).not.toContain('refocus');
  });
});
