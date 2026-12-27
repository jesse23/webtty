// The two placement tables together (object, ADR 075): images placed on the screen, and the
// virtual placements Unicode placeholders name. They share the placement ids, the deletes
// and the fate of their image, and every change is reported so the overlay repaints.

import { type KittyKeys, num } from '../protocol/apc-command';
import { type ImageStore, imageIdOf } from './image-store';
import { type Placement, Placements } from './placements';
import { type VirtualPlacement, VirtualPlacements } from './virtual-placements';

/** What names a placement of either kind. */
type PlacementIds = Pick<Placement, 'imageId' | 'placementId'>;

/** Placements on the screen and virtual ones; the readers take the tables, changes come here. */
export class PlacementTables {
  /** Images placed on the screen. */
  readonly placed = new Placements();
  /** Sizes for images shown by placeholder cells. */
  readonly virtual = new VirtualPlacements();

  /**
   * `changed` is called when a table changed: a placement gone from it but still painted
   * would stay on screen until something unrelated redraws.
   */
  constructor(private readonly changed: () => void) {}

  /** Records an image placed on the screen, replacing one of either kind with its ids. */
  place(p: Placement): void {
    if (p.placementId) this.virtual.removeWhere(sameIds(p));
    this.placed.add(p);
    this.changed();
  }

  /** Records a virtual placement, replacing one of either kind with its ids. */
  placeVirtual(p: VirtualPlacement): void {
    if (p.placementId) this.placed.removeWhere(sameIds(p));
    this.virtual.add(p);
    this.changed();
  }

  /**
   * Empties the screen's table. The virtual ones stay: they are not on the screen, and the
   * placeholder text that showed their images is the terminal's to clear.
   */
  clearScreen(): void {
    this.placed.clear();
    this.changed();
  }

  /** Removes every placement of an image. */
  removeImage(imageId: number): void {
    this.remove((p) => p.imageId === imageId);
  }

  /**
   * Runs an `a=d` command; targets that are not supported are ignored. Only a delete by
   * image reaches virtual placements, as the protocol says. The upper-case targets also
   * free the images in question that no placement of either kind uses any more.
   */
  delete(keys: KittyKeys, images: Pick<ImageStore, 'ids' | 'drop'>): void {
    const target = keys.d ?? 'a';
    const kind = target.toLowerCase();
    const inScope = deleteScope(kind, keys);
    if (!inScope) return;
    if (kind === 'a') {
      if (this.placed.removeWhere(() => true)) this.changed();
    } else {
      const pid = kind !== 'r' && keys.p !== undefined ? num(keys, 'p') : undefined;
      this.remove((p) => inScope(p.imageId) && (pid === undefined || p.placementId === pid));
    }
    if (target === kind) return;
    const used = new Set([...this.placed.values()].map((p) => p.imageId));
    for (const id of images.ids()) {
      if (inScope(id) && !used.has(id) && !this.virtual.has(id)) images.drop(id);
    }
  }

  private remove(match: (p: PlacementIds) => boolean): void {
    const placed = this.placed.removeWhere(match);
    const virtual = this.virtual.removeWhere(match);
    if (placed || virtual) this.changed();
  }
}

function sameIds(a: PlacementIds): (b: PlacementIds) => boolean {
  return (b) => a.imageId === b.imageId && a.placementId === b.placementId;
}

/** The images a delete of `kind` (`d=`, in lower case) is about, or null for one not supported. */
function deleteScope(kind: string, keys: KittyKeys): ((imageId: number) => boolean) | null {
  if (kind === 'a') return () => true;
  if (kind === 'i' || kind === 'n') return (imageId) => imageId === imageIdOf(keys);
  if (kind === 'r') return (imageId) => imageId >= num(keys, 'x') && imageId <= num(keys, 'y');
  return null;
}
