// webtty (ADR 079), not from upstream.
// The Blood engine's OSC 133 marks (object): whether the cursor is at a prompt, where a jump
// to a prompt goes, and which rows are a command's output.

import type { ScreenCell, ScreenRange } from '../engine/engine-types';
import type { BloodContext } from './blood-context';
import type { BloodScreen } from './blood-screen';

const OUTPUT = 2;
const PROMPT = 0;

interface Mark {
  row: number;
  col: number;
  phase: number;
}

/** The semantic prompt marks of the active screen. */
export class BloodMarks {
  constructor(
    private readonly ctx: BloodContext,
    private readonly screen: BloodScreen,
  ) {}

  /** The marks, oldest first. */
  private marks(): Mark[] {
    const words = this.ctx.takeWords(this.ctx.call('vtw_marks'));
    const marks: Mark[] = [];
    for (let i = 0; i < words.length; i += 3) {
      marks.push({ row: words[i], col: words[i + 1], phase: words[i + 2] });
    }
    return marks;
  }

  cursorAtPrompt(): boolean {
    if (this.screen.alternate) return false;
    const at = this.ctx.call('vtw_at_prompt');
    if (at === 1) return true;
    const marks = this.marks();
    // Output has begun: a prompt's row is one until the output starts at its first column
    const own = marks.filter((mark) => mark.row === this.screen.cursorRow);
    const prompt = own.findIndex((mark) => mark.phase !== OUTPUT);
    if (at === 2 && prompt >= 0)
      return !own.slice(prompt).some((mark) => mark.phase === OUTPUT && mark.col === 0);
    // bash 3.2 ends its prompt with C (ADR 074): still a prompt until the line is left
    const [before, last] = marks.filter((mark) => mark.row <= this.screen.cursorRow).slice(-2);
    if (!last || last.phase !== OUTPUT || last.col === 0 || before.phase === OUTPUT) return false;
    for (let row = last.row; row < this.screen.cursorRow; row++) {
      if (this.ctx.call('vtw_wrapped', row) !== 1) return false;
    }
    return true;
  }

  /** The row `delta` prompts from `top` (negative is up), at most the top of the screen. */
  promptJumpRow(top: number, delta: number): number {
    if (delta === 0) return top;
    const rows = this.marks()
      .filter((mark) => mark.phase === PROMPT)
      .map((mark) => mark.row);
    const ahead =
      delta < 0 ? rows.filter((row) => row < top).reverse() : rows.filter((row) => row > top);
    const row = ahead[Math.min(Math.abs(delta), ahead.length) - 1] ?? top;
    return Math.min(row, this.screen.scrollback);
  }

  /** The output that holds `cell`, from its C mark to the next mark; null outside of one. */
  outputAt(cell: ScreenCell): ScreenRange | null {
    const marks = this.marks();
    const next = marks.findIndex(
      (mark) => mark.row > cell.row || (mark.row === cell.row && mark.col > cell.col),
    );
    const mark = marks.at(next < 0 ? -1 : next - 1);
    if (next === 0 || mark?.phase !== OUTPUT) return null;
    const end = next < 0 ? this.screen.cursorRow : marks[next].row - (marks[next].col > 0 ? 0 : 1);
    return { start: { row: mark.row, col: mark.col }, end: { row: end, col: this.ctx.cols - 1 } };
  }
}
