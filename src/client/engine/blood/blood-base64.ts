// webtty (ADR 079), not from upstream.
// Base64 for the Blood engine (util): the lenient form of OSC 52, and the strict one of
// OSC 5522 with its texts.

/** The bytes of base64, its padding optional; null if it is none. */
export function fromBase64(text: string): Uint8Array<ArrayBuffer> | null {
  try {
    return Uint8Array.from(atob(text), (char) => char.charCodeAt(0));
  } catch {
    return null;
  }
}

/** The bytes of base64 in whole groups with their padding, and nothing else; null if it is none. */
export function fromStrictBase64(text: string): Uint8Array<ArrayBuffer> | null {
  return text.length % 4 === 0 && /^[A-Za-z0-9+/]*={0,2}$/.test(text) ? fromBase64(text) : null;
}

/** The UTF-8 text in strict base64; null if it is none. */
export function textFromBase64(text: string): string | null {
  const bytes = fromStrictBase64(text);
  if (bytes === null) return null;
  try {
    return new TextDecoder('utf-8', { fatal: true, ignoreBOM: true }).decode(bytes);
  } catch {
    return null;
  }
}
