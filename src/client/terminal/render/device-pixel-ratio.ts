// webtty (ADR 039, ADR 061), not from upstream.
// The device pixel ratio (util): the whole one the canvas is drawn at, the page's own as it
// changes, followed through a re-armed resolution media query, and a cell in its pixels.

/**
 * The ratio the canvas is drawn at: the device pixel ratio rounded up to a whole
 * number. A fractional ratio (browser zoom, Windows 125%/150%) would put cell edges
 * between device pixels and make the backing-store size fractional; the browser
 * scales the whole-ratio canvas down instead (coder/ghostty-web#198). Browsers
 * report some whole ratios with float noise (2.0000000298023224), which must not
 * round up to the next whole ratio.
 */
export function wholeDevicePixelRatio(ratio: number | undefined): number {
  return Math.max(1, Math.ceil((ratio || 1) - 1e-3));
}

/**
 * Calls onChange with the new window.devicePixelRatio whenever it changes (moving
 * to a display with a different scale, browser zoom). A resolution media query
 * only matches one ratio, so it is re-armed for each new ratio. Returns a function
 * that stops watching.
 */
export function watchDevicePixelRatio(
  win: Pick<Window, 'devicePixelRatio' | 'matchMedia'>,
  onChange: (ratio: number) => void,
): () => void {
  let stop = () => {};
  const arm = () => {
    if (typeof win.matchMedia !== 'function') return;
    const query = win.matchMedia(`(resolution: ${win.devicePixelRatio || 1}dppx)`);
    const listener = () => {
      onChange(win.devicePixelRatio || 1);
      arm();
    };
    query.addEventListener('change', listener, { once: true });
    stop = () => query.removeEventListener('change', listener);
  };
  arm();
  return () => stop();
}

/**
 * A cell's size in whole device pixels, as the engine reports it to programs (XTWINOPS
 * 14/16/18/19 t, mode 2048): the CSS cell times `devicePixelRatio`, rounded, at least 1.
 * Programs size their image frames as columns times this, so the kitty feature asks for it
 * too. (webtty, ADR 042)
 */
export function deviceCellPixels(cssCell: number, dpr: number): number {
  return Math.max(1, Math.round(cssCell * dpr));
}

/** The page's device pixel ratio, 1 outside a browser or when the window reports none. */
export function pageDevicePixelRatio(): number {
  return (typeof window !== 'undefined' && window.devicePixelRatio) || 1;
}

/** A `cell` of CSS pixels in whole device pixels (deviceCellPixels on each side). (webtty, ADR 042) */
export function cellDevicePixels(
  cell: { width: number; height: number },
  dpr: number = pageDevicePixelRatio(),
): { width: number; height: number } {
  return { width: deviceCellPixels(cell.width, dpr), height: deviceCellPixels(cell.height, dpr) };
}
