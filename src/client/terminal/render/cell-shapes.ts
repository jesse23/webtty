// webtty (ADR 061), not from upstream.
// The cell shapes (util): draws the characters that have to fill their cell exactly as
// shapes: the Powerline symbols (U+E0B0 to U+E0BF) and the block elements (U+2580 to
// U+259F). A font draws them as high as its own line, which is not the cell's height, so
// they stood out over the background beside them. Ghostty also draws them itself.

/** Whether `codepoint` is a Powerline symbol: an arrow, a round end or a slope of a bar. */
export function isPowerline(codepoint: number): boolean {
  return codepoint >= 0xe0b0 && codepoint <= 0xe0bf;
}

/** Whether `codepoint` is drawn as a shape instead of with the font. */
export function isCellShape(codepoint: number): boolean {
  return (codepoint >= 0x2580 && codepoint <= 0x259f) || isPowerline(codepoint);
}

/**
 * Draws `codepoint`, one `isCellShape` is true for, in the context's fill colour and alpha,
 * filling the cell at `x`, `y` and nothing outside it. The cell's edges must lie on device
 * pixels; `ratio` is how many of them one unit has, so the edges inside it do too.
 */
export function drawCellShape(
  ctx: CanvasRenderingContext2D,
  codepoint: number,
  x: number,
  y: number,
  width: number,
  height: number,
  ratio: number,
): void {
  if (isPowerline(codepoint)) drawPowerline(ctx, codepoint, x, y, width, height);
  else drawBlock(ctx, codepoint, x, y, width, height, ratio);
}

/** The quarters of U+2596 to U+259F: 1 top left, 2 top right, 4 bottom left, 8 bottom right. */
const QUADRANTS = [4, 8, 1, 13, 9, 7, 11, 2, 6, 14];

/**
 * `count` eighths of `size` on a whole device pixel. Rounded from the nearer end, so that a
 * part is as thick on one side of the cell as on the other.
 */
function eighths(size: number, count: number, ratio: number): number {
  if (count > 4) return size - eighths(size, 8 - count, ratio);
  return Math.round((size * ratio * count) / 8) / ratio;
}

function drawBlock(
  ctx: CanvasRenderingContext2D,
  codepoint: number,
  x: number,
  y: number,
  width: number,
  height: number,
  ratio: number,
): void {
  // A rectangle between two points in eighths of the cell
  const fill = (left: number, top: number, right: number, bottom: number) => {
    const x0 = eighths(width, left, ratio);
    const y0 = eighths(height, top, ratio);
    const x1 = eighths(width, right, ratio);
    const y1 = eighths(height, bottom, ratio);
    ctx.fillRect(x + x0, y + y0, x1 - x0, y1 - y0);
  };
  if (codepoint === 0x2580) fill(0, 0, 8, 4);
  else if (codepoint <= 0x2588) fill(0, 0x2588 - codepoint, 8, 8);
  else if (codepoint <= 0x258f) fill(0, 0, 0x2590 - codepoint, 8);
  else if (codepoint === 0x2590) fill(4, 0, 8, 8);
  else if (codepoint <= 0x2593) {
    // The shades: a quarter, a half and three quarters of the colour
    const alpha = ctx.globalAlpha;
    ctx.globalAlpha = (alpha * (codepoint - 0x2590)) / 4;
    fill(0, 0, 8, 8);
    ctx.globalAlpha = alpha;
  } else if (codepoint === 0x2594) fill(0, 0, 8, 1);
  else if (codepoint === 0x2595) fill(7, 0, 8, 8);
  else {
    const quarters = QUADRANTS[codepoint - 0x2596];
    if (quarters & 1) fill(0, 0, 4, 4);
    if (quarters & 2) fill(4, 0, 8, 4);
    if (quarters & 4) fill(0, 4, 4, 8);
    if (quarters & 8) fill(4, 4, 8, 8);
  }
}

/** The symbols drawn as the mirror image of another one. */
const MIRRORED = new Set([0xe0b2, 0xe0b3, 0xe0b6, 0xe0b7, 0xe0ba, 0xe0bb, 0xe0bd, 0xe0be]);

function drawPowerline(
  ctx: CanvasRenderingContext2D,
  codepoint: number,
  x: number,
  y: number,
  width: number,
  height: number,
): void {
  const middle = height / 2;
  const line = Math.max(1, Math.round(width / 8));
  const mirrored = MIRRORED.has(codepoint);
  const polygon = (...points: number[]) => {
    for (let i = 0; i < points.length; i += 2) {
      const px = mirrored ? x + width - points[i] : x + points[i];
      if (i === 0) ctx.moveTo(px, y + points[1]);
      else ctx.lineTo(px, y + points[i + 1]);
    }
  };
  // Half an ellipse on the cell's flat side, `inset` inside the cell
  const arc = (inset: number, back: boolean) => {
    const start = back ? Math.PI / 2 : -Math.PI / 2;
    const flat = mirrored ? x + width : x;
    ctx.ellipse(
      flat,
      y + middle,
      width - inset,
      middle - inset,
      0,
      start,
      -start,
      mirrored !== back,
    );
  };

  ctx.beginPath();
  switch (codepoint) {
    case 0xe0b0:
    case 0xe0b2:
      polygon(0, 0, width, middle, 0, height);
      break;
    case 0xe0b1:
    case 0xe0b3: {
      // The arrow's outline, `line` thick on its inside
      const across = (line * Math.hypot(width, middle)) / middle;
      const down = (across * middle) / width;
      polygon(0, 0, width, middle, 0, height, 0, height - down, width - across, middle, 0, down);
      break;
    }
    case 0xe0b4:
    case 0xe0b6:
      arc(0, false);
      break;
    case 0xe0b5:
    case 0xe0b7:
      arc(0, false);
      arc(line, true);
      break;
    case 0xe0b8:
    case 0xe0ba:
      polygon(0, 0, width, height, 0, height);
      break;
    case 0xe0bc:
    case 0xe0be:
      polygon(0, 0, width, 0, 0, height);
      break;
    default: {
      // U+E0B9 and U+E0BF fall to the right, U+E0BB and U+E0BD to the left
      const across = (line * Math.hypot(width, height)) / height / 2;
      const down = (across * height) / width;
      const right = width - across;
      polygon(0, 0, across, 0, width, height - down, width, height, right, height, 0, down);
    }
  }
  ctx.fill();
}
