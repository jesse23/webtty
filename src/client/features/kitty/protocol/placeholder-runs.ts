// Reads a row's Unicode placeholder cells (util, pure, ADR 075): the image, placement and
// image cell each one names, what it inherits from the cell on its left, and the runs of
// neighbours that show one stretch of an image.

import { diacriticNumber } from './rowcolumn-diacritics';

/** A U+10EEEE cell as the terminal stores it; the vendored `PlaceholderCell` satisfies it. */
export interface PlaceholderInput {
  /** Screen column. */
  col: number;
  /** The foreground as set: a 256-colour index, 0xRRGGBB, or 0 for the default. */
  fg: number;
  /** The underline colour, likewise. */
  underline: number;
  /** The placeholder and the marks after it. */
  text: string;
}

/** Neighbouring cells of one row that show neighbouring cells of one image row. */
export interface PlaceholderRun {
  imageId: number;
  /** 0 when the cells name none: any virtual placement of the image. */
  placementId: number;
  /** Row and first column in the image's cell grid. */
  imageRow: number;
  imageCol: number;
  /** First screen column, and how many columns. */
  col: number;
  cols: number;
}

/** What one cell says itself: undefined where it has no (valid) mark. */
interface Marks {
  row?: number;
  col?: number;
  /** The most significant byte of the image id. */
  high?: number;
}

const HIGH_BYTE = 0x1000000;

function marksOf(text: string): Marks {
  const [, row, col, high] = [...text].map((ch) => diacriticNumber(ch.codePointAt(0) as number));
  return { row, col, high: high !== undefined && high < 256 ? high : undefined };
}

/**
 * Groups a row's placeholder cells, given left to right, into runs. A cell that leaves out
 * its row, column or high byte takes them from the cell on its left when that one has the
 * same colours and, as far as the cell says, is the image cell just before it; otherwise
 * what is missing is 0.
 */
export function placeholderRuns(cells: readonly PlaceholderInput[]): PlaceholderRun[] {
  const runs: PlaceholderRun[] = [];
  let run: PlaceholderRun | undefined;
  let left: PlaceholderInput | undefined;
  let high = 0;
  for (const cell of cells) {
    const marks = marksOf(cell.text);
    const continues =
      run !== undefined &&
      left?.col === cell.col - 1 &&
      left.fg === cell.fg &&
      left.underline === cell.underline &&
      (marks.row ?? run.imageRow) === run.imageRow &&
      (marks.col ?? run.imageCol + run.cols) === run.imageCol + run.cols &&
      (marks.high ?? high) === high;
    if (run && continues) run.cols++;
    else {
      high = marks.high ?? 0;
      run = {
        imageId: high * HIGH_BYTE + cell.fg,
        placementId: cell.underline,
        imageRow: marks.row ?? 0,
        imageCol: marks.col ?? 0,
        col: cell.col,
        cols: 1,
      };
      runs.push(run);
    }
    left = cell;
  }
  return runs;
}
