// Layout sizes for an element (test fake, ADR 064): happy-dom does no layout, so a test
// sets what the code under test measures.

/** Gives `element` the layout sizes `sizes`, such as its clientWidth; again, new ones. */
export function measure(element: HTMLElement, sizes: Record<string, number>): void {
  for (const [name, value] of Object.entries(sizes)) {
    Object.defineProperty(element, name, { value, configurable: true });
  }
}
