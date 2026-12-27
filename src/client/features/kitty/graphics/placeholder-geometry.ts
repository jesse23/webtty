// Where Unicode placeholders draw their images (util, pure, ADR 075): the rows of the view
// merged into blocks, and the part of the fitted image each block shows.

import { cellSpan } from '../protocol/cell-geometry';
import {
  type PlaceholderInput,
  type PlaceholderRun,
  placeholderRuns,
} from '../protocol/placeholder-runs';
import type { CellSize, Scale } from './kitty-terminal';
import type { DrawRect } from './placement-geometry';
import type { VirtualPlacement } from './virtual-placements';

/** A rectangle of placeholder cells that shows one rectangle of an image's cells. */
export interface PlaceholderBlock extends PlaceholderRun {
  /** First viewport row; -1 is the row above, in view at a fraction of a line. */
  row: number;
  rows: number;
}

/**
 * The blocks in viewport rows `first` to `last`. Runs that go on in the next row join one
 * block, so an image that is whole is drawn in one piece, with no seams between its rows.
 */
export function placeholderBlocks(
  first: number,
  last: number,
  cellsAt: (row: number) => readonly PlaceholderInput[] | null,
): PlaceholderBlock[] {
  const blocks: PlaceholderBlock[] = [];
  let above: PlaceholderBlock[] = [];
  for (let row = first; row <= last; row++) {
    const cells = cellsAt(row);
    const here: PlaceholderBlock[] = [];
    for (const run of cells ? placeholderRuns(cells) : []) {
      let block = above.find((b) => continuesBelow(b, run));
      if (block) block.rows++;
      else {
        block = { ...run, row, rows: 1 };
        blocks.push(block);
      }
      here.push(block);
    }
    above = here;
  }
  return blocks;
}

function continuesBelow(b: PlaceholderBlock, run: PlaceholderRun): boolean {
  return (
    b.imageId === run.imageId &&
    b.placementId === run.placementId &&
    b.col === run.col &&
    b.cols === run.cols &&
    b.imageCol === run.imageCol &&
    b.imageRow + b.rows === run.imageRow
  );
}

/**
 * What `block` draws, in CSS pixels from the overlay's top left. The image is scaled to fit
 * the placement's cells with its aspect ratio kept, and centred in them; the block shows
 * the part that falls on its cells. Null when none does: the margin beside the image, or a
 * cell past the placement's size. `offset` is the smooth-scroll offset (ADR 043).
 */
export function placeholderRect(
  block: PlaceholderBlock,
  placement: VirtualPlacement,
  bitmap: { width: number; height: number },
  cell: CellSize,
  scale: Scale,
  offset: number,
): DrawRect | null {
  const { srcX: sx, srcY: sy } = placement;
  const sw = Math.min(placement.srcW || bitmap.width, bitmap.width - sx);
  const sh = Math.min(placement.srcH || bitmap.height, bitmap.height - sy);
  if (sw <= 0 || sh <= 0) return null;

  const size = { width: sw / scale.x, height: sh / scale.y };
  const grid = { c: String(placement.cols), r: String(placement.rows) };
  const span = cellSpan(grid, size, cell.width, cell.height);
  const boxW = span.cols * cell.width;
  const boxH = span.rows * cell.height;
  const fit = Math.min(boxW / size.width, boxH / size.height);
  const w = size.width * fit;
  const h = size.height * fit;
  // The image and the block in the box's pixels, and where they overlap
  const left = (boxW - w) / 2;
  const top = (boxH - h) / 2;
  const blockX = block.imageCol * cell.width;
  const blockY = block.imageRow * cell.height;
  const x0 = Math.max(left, blockX);
  const y0 = Math.max(top, blockY);
  const x1 = Math.min(left + w, blockX + block.cols * cell.width);
  const y1 = Math.min(top + h, blockY + block.rows * cell.height);
  if (x1 <= x0 || y1 <= y0) return null;
  return {
    sx: sx + ((x0 - left) / w) * sw,
    sy: sy + ((y0 - top) / h) * sh,
    sw: ((x1 - x0) / w) * sw,
    sh: ((y1 - y0) / h) * sh,
    x: block.col * cell.width + x0 - blockX,
    y: block.row * cell.height + y0 - blockY + offset,
    dw: x1 - x0,
    dh: y1 - y0,
  };
}
