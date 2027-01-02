// Derived from coder/ghostty-web lib/types.ts (MIT, see LICENSE and PROVENANCE.md in terminal/).
// A detected link (types): buffer positions and ranges, and what the link detector gives the
// mouse controller (ADR 061).

/** A cell in the buffer, by absolute row, where links are found and hovered. */
export interface IBufferCellPosition {
  x: number; // Column (0-based)
  y: number; // Row (0-based, absolute buffer position)
}

/** The cells a link covers. */
export interface IBufferRange {
  start: IBufferCellPosition;
  end: IBufferCellPosition; // Inclusive
}

/** A detected link: what the renderer underlines and a modifier click opens. */
export interface ILink {
  /** The URL or text of the link */
  text: string;

  /** The range of the link in the buffer */
  range: IBufferRange;

  /** Called when the link is clicked, with the modifiers in the event */
  activate(event: Pick<MouseEvent, 'ctrlKey' | 'metaKey'>): void;
}
