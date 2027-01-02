// The options a test's terminal is made with where the test does not say otherwise (test
// support, ADR 064): the page itself passes every one from its config.

import type { ITerminalOptions } from '../terminal/terminal-options';

/** `given` over one plain value for every option; without an `engine`, no engine can be made. */
export function terminalOptions(given: Partial<ITerminalOptions> = {}): ITerminalOptions {
  return {
    engine: {} as never,
    cols: 80,
    rows: 24,
    cursorStyle: 'block',
    cursorBlink: false,
    theme: {},
    colorScheme: undefined,
    scrollbackLines: 10000,
    fontSize: 15,
    fontFamily: 'monospace',
    mouseScrollSpeed: 1,
    copyOnSelect: true,
    rightClickBehavior: 'contextMenu',
    clipboardWrite: true,
    desktopNotifications: true,
    resizePullScrollback: true,
    ...given,
  };
}
