// Derived from coder/ghostty-web lib/index.ts (MIT, see LICENSE and PROVENANCE.md in terminal/).
// The terminal's public barrel: the only path webtty's app code imports the terminal
// through (ADR 060, ADR 061). It follows xterm.js' naming, and its runtime names are
// pinned by barrel.test.ts.

// The interface to the engine
export type { EngineCell } from '../engine/cell-types';
export type { DesktopNotification, EngineTerminal, TerminalEngine } from '../engine/engine-types';
export type { Disposable, ListenerTarget } from '../lifecycle/disposable-store';
export { DisposableStore, listen, toDisposable } from '../lifecycle/disposable-store';
export type { IEvent } from '../lifecycle/event-emitter';
export { EventEmitter } from '../lifecycle/event-emitter';
export type { Pace } from './glide';
// webtty's scrolling motion (ADR 045), the device pixels (ADR 039, ADR 042), the part of the canvas in view
// (ADR 043) and teardown (ADR 065)
export { AT_ONCE, easeOutCubic, FRAME_MS, Glide, linear } from './glide';
export { deviceCellPixels, watchDevicePixelRatio } from './render/device-pixel-ratio';
export type { VisibleArea } from './render/viewport-clip';
export { Terminal } from './terminal';
export type { ITerminalOptions } from './terminal-options';
