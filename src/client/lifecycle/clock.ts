// webtty (ADR 064), not from upstream.
// The one clock of the terminal's parts (service): time, timers and animation frames, the
// page's own by default and a `ManualClock` in tests, which then run them by hand.

/** Time, timers and animation frames. */
export interface Clock {
  /** Milliseconds that only go up, as `performance.now()`. */
  now(): number;
  setTimeout(run: () => void, ms: number): number;
  clearTimeout(id: number | undefined): void;
  setInterval(run: () => void, ms: number): number;
  clearInterval(id: number | undefined): void;
  requestAnimationFrame(callback: (now: number) => void): number;
  cancelAnimationFrame(id: number): void;
}

/** The page's clock; each global is read when called. */
export const browserClock: Clock = {
  now: () => performance.now(),
  setTimeout: (run, ms) => window.setTimeout(run, ms),
  clearTimeout: (id) => window.clearTimeout(id),
  setInterval: (run, ms) => window.setInterval(run, ms),
  clearInterval: (id) => window.clearInterval(id),
  requestAnimationFrame: (callback) => requestAnimationFrame(callback),
  cancelAnimationFrame: (id) => cancelAnimationFrame(id),
};
