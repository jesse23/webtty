import { describe, expect, test } from 'bun:test';
import { engineChoice } from './engine-choice';

describe('engineChoice (ADR 079)', () => {
  test('Ghostty is the engine unless the address asks for Blood', () => {
    for (const search of ['', '?', '?vt=', '?vt=ghostty', '?vt=other', '?blood', '?VT=blood']) {
      expect(engineChoice(search)).toEqual({ name: 'ghostty', url: '/ghostty-vt-small.wasm' });
    }
  });

  test('vt=blood picks Blood, whatever else the address holds', () => {
    for (const search of ['?vt=blood', '?a=1&vt=blood']) {
      expect(engineChoice(search)).toEqual({ name: 'blood', url: '/dist/blood-vt.wasm' });
    }
  });
});
