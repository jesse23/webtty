import { describe, expect, test } from 'bun:test';
import { applyOptionChange, type OptionChangeHost } from '../../ghostty-web/core/option-changes';
import { type TerminalOptionValues, withDefaults } from '../../ghostty-web/core/options-proxy';

// What an option set after open() changes, on a host that logs each call.

const OPTIONS = withDefaults({
  ghostty: {} as never,
  cursorStyle: 'bar',
  cursorBlink: true,
  fontSize: 18,
  fontFamily: 'serif',
  cols: 100,
  rows: 30,
  theme: { background: '#fafafa', red: '#010203' },
  colorScheme: 'light',
});

function host(opened = true) {
  const log: string[] = [];
  const target: OptionChangeHost = {
    options: () => OPTIONS,
    engine: () =>
      opened
        ? {
            setDefaultCursor: (style, blink) => void log.push(`cursor ${style} ${blink}`),
            setColors: ({ bgColor, palette }) => void log.push(`colors ${bgColor} ${palette?.[1]}`),
            setColorScheme: (scheme) => void log.push(`scheme ${scheme}`),
          }
        : undefined,
    renderer: () =>
      opened
        ? {
            setFontSize: (size) => void log.push(`size ${size}`),
            setFontFamily: (family) => void log.push(`family ${family}`),
            appColors: {
              setTheme: (theme, unfilled) => void log.push(`theme ${theme.background} ${unfilled}`),
            },
          }
        : undefined,
    drainReplies: () => void log.push('drain'),
    fontChanged: () => void log.push('font changed'),
    resize: (cols, rows) => void log.push(`resize ${cols}x${rows}`),
  };
  return { target, log };
}

const THEMED = ['theme #fafafa 16448250', 'colors 16448250 66051', 'scheme light', 'drain'];

describe('applyOptionChange', () => {
  test.each<[keyof TerminalOptionValues, string[]]>([
    ['cursorStyle', ['cursor bar true']],
    ['cursorBlink', ['cursor bar true']],
    ['fontSize', ['size 18', 'font changed']],
    ['fontFamily', ['family serif', 'font changed']],
    ['theme', THEMED],
    ['colorScheme', THEMED],
    ['cols', ['resize 100x30']],
    ['rows', ['resize 100x30']],
    ['disableStdin', []],
    ['copyOnSelect', []],
    ['mouseScrollSpeed', []],
  ])('a change of %s applies %j', (key, applied) => {
    const { target, log } = host();
    applyOptionChange(key, 'new', 'old', target);
    expect(log).toEqual(applied);
  });

  test('setting the value an option already has does nothing', () => {
    const { target, log } = host();
    applyOptionChange('fontSize', 18, 18, target);
    expect(log).toEqual([]);
  });

  test('without an open terminal, font and theme changes reach nothing; the size still resizes', () => {
    const { target, log } = host(false);
    for (const key of ['fontSize', 'fontFamily', 'theme', 'cursorStyle', 'cols'] as const) {
      applyOptionChange(key, 1, 2, target);
    }
    expect(log).toEqual(['drain', 'resize 100x30']);
  });
});
