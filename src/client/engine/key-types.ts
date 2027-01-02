// Derived from coder/ghostty-web lib/types.ts (MIT, see LICENSE and PROVENANCE.md in terminal/).
// The modifiers of a key or mouse event, and what of a keydown the engine encodes (types).

/** The modifier bits of an event, as the engine reads them. */
export enum Mods {
  NONE = 0,
  SHIFT = 1 << 0,
  CTRL = 1 << 1,
  ALT = 1 << 2,
  SUPER = 1 << 3, // Windows/Command key
}

/** The parts of a keydown that its encoding reads, so tests pass plain objects. */
export type KeyEventFields = Pick<
  KeyboardEvent,
  'key' | 'code' | 'shiftKey' | 'ctrlKey' | 'altKey' | 'metaKey'
>;

/**
 * The modifier flags of a key or mouse event. CapsLock and NumLock are not in
 * KeyboardEvent's modifiers, so they are never set.
 */
export function keyMods(
  event: Pick<KeyEventFields, 'shiftKey' | 'ctrlKey' | 'altKey' | 'metaKey'>,
): Mods {
  let mods = Mods.NONE;
  if (event.shiftKey) mods |= Mods.SHIFT;
  if (event.ctrlKey) mods |= Mods.CTRL;
  if (event.altKey) mods |= Mods.ALT;
  if (event.metaKey) mods |= Mods.SUPER;
  return mods;
}
