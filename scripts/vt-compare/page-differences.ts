// What two pages differ in after the same step (service, ADR 079, ADR 084).

import type { Cdp } from '../scroll-bench/cdp';
import type { Seen } from './page-run';

/**
 * Says what differs; empty if nothing does. A channel of a pixel may be `tolerance` off. The
 * pictures are compared in the page of `cdp`.
 */
export async function pageDifferences(
  cdp: Cdp,
  a: Seen,
  b: Seen,
  tolerance: number,
): Promise<string[]> {
  const found: string[] = [];
  if (a.failed || b.failed) found.push(`it fails: ${a.failed ?? 'no'} | ${b.failed ?? 'no'}`);
  if (a.picture !== b.picture) {
    const { count, at } = await pixels(cdp, a.picture, b.picture, tolerance);
    if (count) found.push(`${count} pixels from ${at} on`);
  }
  if (a.title !== b.title) found.push(`the title: ${a.title} | ${b.title}`);
  if (a.sent.join() !== b.sent.join()) {
    found.push(`what is sent: ${a.sent.join()} | ${b.sent.join()}`);
  }
  return found;
}

/** How many pixels of two pictures differ, and where the first one is. */
function pixels(
  cdp: Cdp,
  a: string,
  b: string,
  tolerance: number,
): Promise<{ count: number; at: string }> {
  return cdp.eval(`(async () => {
    const read = async (data) => {
      const image = await createImageBitmap(await (await fetch('data:image/png;base64,' + data)).blob());
      const context = new OffscreenCanvas(image.width, image.height).getContext('2d');
      context.drawImage(image, 0, 0);
      return context.getImageData(0, 0, image.width, image.height);
    };
    const [a, b] = [await read(${JSON.stringify(a)}), await read(${JSON.stringify(b)})];
    if (a.width !== b.width || a.height !== b.height) return { count: Infinity, at: 'the size' };
    let count = 0, at = '';
    for (let i = 0; i < a.data.length; i += 4) {
      let off = 0;
      for (let k = 0; k < 3; k++) off = Math.max(off, Math.abs(a.data[i + k] - b.data[i + k]));
      if (off <= ${tolerance}) continue;
      if (!count++) at = (i / 4 % a.width) + ',' + Math.floor(i / 4 / a.width);
    }
    return { count, at };
  })()`);
}
