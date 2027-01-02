// Derived from coder/ghostty-web lib/renderer.ts (MIT, see LICENSE and PROVENANCE.md in terminal/).
// The 2D context of a canvas (util).

/** The context to draw on `canvas` with; a browser that gives none cannot show the terminal. */
export function context2d(canvas: HTMLCanvasElement): CanvasRenderingContext2D {
  const ctx = canvas.getContext('2d', { alpha: true });
  if (!ctx) throw new Error('Failed to get 2D rendering context');
  return ctx;
}
