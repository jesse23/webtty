// The virtual placements of Unicode placeholders (object, ADR 075): `U=1` commands that
// put nothing on the screen but say how big an image is where placeholder cells name it.

import { type KittyKeys, num } from '../protocol/apc-command';
import { KittyError } from './kitty-error';
import { assertCursorMovable } from './placement-geometry';

/** The size, and the part of its image, that placeholder cells naming it show. */
export interface VirtualPlacement {
  imageId: number;
  placementId: number;
  /** Size in cells; 0 when the command left it out, and the image decides. */
  cols: number;
  rows: number;
  /** Source rectangle in the image, 0 x 0 for all of it. */
  srcX: number;
  srcY: number;
  srcW: number;
  srcH: number;
}

/** Whether a command makes a virtual placement. */
export function isVirtual(keys: KittyKeys): boolean {
  return num(keys, 'U') === 1;
}

/**
 * Refuses a placement that cannot be made of an image of `size`: a virtual one relative to
 * another, which the protocol rules out, or one that cannot move the cursor.
 */
export function assertPlaceable(keys: KittyKeys, size: { width: number; height: number }): void {
  if (!isVirtual(keys)) assertCursorMovable(keys, size);
  else if (keys.P !== undefined || keys.Q !== undefined) {
    throw new KittyError('EINVAL', 'a virtual placement cannot be relative');
  }
}

/** The virtual placement a command makes for `imageId`. */
export function virtualPlacement(keys: KittyKeys, imageId: number): VirtualPlacement {
  const count = (key: string) => Math.max(0, Math.floor(num(keys, key)));
  return {
    imageId,
    placementId: num(keys, 'p'),
    cols: count('c'),
    rows: count('r'),
    srcX: count('x'),
    srcY: count('y'),
    srcW: count('w'),
    srcH: count('h'),
  };
}

/** Virtual placements by image and placement id. */
export class VirtualPlacements {
  private readonly images = new Map<number, Map<number, VirtualPlacement>>();

  /** Number of images that have one; 0 means no placeholder can show anything. */
  get size(): number {
    return this.images.size;
  }

  /** Whether the image has any virtual placement. */
  has(imageId: number): boolean {
    return this.images.has(imageId);
  }

  /** The placement a cell names; placement id 0 finds the image's oldest one. */
  find(imageId: number, placementId: number): VirtualPlacement | undefined {
    const placements = this.images.get(imageId);
    if (placementId) return placements?.get(placementId);
    return placements?.values().next().value;
  }

  /** Records `p`, replacing an earlier one with the same image and placement id. */
  add(p: VirtualPlacement): void {
    const placements = this.images.get(p.imageId) ?? new Map<number, VirtualPlacement>();
    placements.set(p.placementId, p);
    this.images.set(p.imageId, placements);
  }

  /** Removes the placement with these ids, if there is one. */
  remove(imageId: number, placementId: number): void {
    const placements = this.images.get(imageId);
    if (placements?.delete(placementId) && placements.size === 0) this.images.delete(imageId);
  }

  /** Removes every placement `match` accepts; returns whether any was removed. */
  removeWhere(match: (p: VirtualPlacement) => boolean): boolean {
    let removed = false;
    for (const [imageId, placements] of this.images) {
      for (const [placementId, p] of placements) {
        if (!match(p)) continue;
        placements.delete(placementId);
        removed = true;
      }
      if (placements.size === 0) this.images.delete(imageId);
    }
    return removed;
  }

  /** Removes every virtual placement. */
  clear(): void {
    this.images.clear();
  }
}
