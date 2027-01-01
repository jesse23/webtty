// Which engine the page runs (util, pure; ADR 079): Ghostty's libghostty-vt, or Blood's pkg/vt
// with `?vt=blood` in the page's address. Only the chosen one is loaded.

/** The engines a page can run. */
export type EngineName = 'ghostty' | 'blood';

/** An engine and the URL the server serves its wasm at. */
export interface EngineChoice {
  name: EngineName;
  url: string;
}

const ENGINES: Record<EngineName, EngineChoice> = {
  ghostty: { name: 'ghostty', url: '/ghostty-vt-small.wasm' },
  blood: { name: 'blood', url: '/dist/blood-vt.wasm' },
};

/** The engine for a page whose address has the query `search`; Ghostty unless it names Blood. */
export function engineChoice(search: string): EngineChoice {
  return new URLSearchParams(search).get('vt') === 'blood' ? ENGINES.blood : ENGINES.ghostty;
}
