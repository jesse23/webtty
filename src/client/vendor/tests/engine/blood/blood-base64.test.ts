import { describe, expect, test } from 'bun:test';
import {
  fromBase64,
  fromStrictBase64,
  textFromBase64,
} from '../../../ghostty-web/engine/blood/blood-base64';

describe('fromBase64', () => {
  test('takes base64 with or without padding, and nothing else', () => {
    expect(fromBase64('aGk=')).toEqual(Uint8Array.of(104, 105));
    expect(fromBase64('aGk')).toEqual(Uint8Array.of(104, 105));
    expect(fromBase64('!')).toBeNull();
  });
});

describe('fromStrictBase64', () => {
  test('takes whole groups with their padding', () => {
    expect(fromStrictBase64('')).toEqual(new Uint8Array(0));
    expect(fromStrictBase64('aGk=')).toEqual(Uint8Array.of(104, 105));
  });

  test.each(['aGk', 'aG k', 'aG=k', 'a===', '====', 'aGk=aGk=', 'aG\nk'])('refuses %j', (text) => {
    expect(fromStrictBase64(text)).toBeNull();
  });
});

describe('textFromBase64', () => {
  test('takes UTF-8 only, and keeps a byte order mark', () => {
    expect(textFromBase64('w6k=')).toBe('é');
    expect(textFromBase64('77u/YQ==')).toBe('\ufeffa');
    expect(textFromBase64('/w==')).toBeNull();
    expect(textFromBase64('!')).toBeNull();
  });
});
