// Tests for the request gate: the config is read per request, a broken one opens nothing, and
// a refused upgrade is a complete HTTP 403 on a closed socket (ADR 071).
import { describe, expect, spyOn, test } from 'bun:test';
import { PassThrough } from 'node:stream';
import { DEFAULT_CONFIG } from '../../config';
import { createRequestGate, rejectUpgrade } from './request-gate';

const from = (origin: string) => ({ headers: { host: 'localhost:2346', origin } });

describe('createRequestGate', () => {
  test('an edit of allowedOrigins applies to the next request', () => {
    let allowedOrigins: string[] = [];
    const gate = createRequestGate(() => ({ ...DEFAULT_CONFIG, allowedOrigins }));
    expect(gate(from('https://app.example.com')).allowed).toBe(false);
    allowedOrigins = ['https://app.example.com'];
    expect(gate(from('https://app.example.com')).allowed).toBe(true);
  });

  test('a config that cannot be read allows local origins only', () => {
    const errorSpy = spyOn(console, 'error').mockImplementation(() => {});
    const gate = createRequestGate(() => {
      throw new Error('bad config');
    });
    expect(gate(from('http://localhost:3000')).allowed).toBe(true);
    expect(errorSpy).not.toHaveBeenCalled();
    expect(gate(from('https://app.example.com')).allowed).toBe(false);
    expect(errorSpy).toHaveBeenCalledTimes(1);
    errorSpy.mockRestore();
  });
});

describe('rejectUpgrade', () => {
  test('writes the 403 and destroys the socket', async () => {
    const socket = new PassThrough();
    const closed = new Promise<void>((resolve) => socket.on('close', () => resolve()));
    let sent = '';
    socket.on('data', (chunk) => {
      sent += String(chunk);
    });
    rejectUpgrade(socket, 'why');
    await closed;
    expect(sent).toBe(
      'HTTP/1.1 403 Forbidden\r\nConnection: close\r\nContent-Type: text/plain\r\nContent-Length: 3\r\n\r\nwhy',
    );
  });

  test('a socket that fails while it is refused is destroyed, not thrown', () => {
    const socket = new PassThrough();
    rejectUpgrade(socket, 'why');
    socket.emit('error', new Error('reset'));
    expect(socket.destroyed).toBe(true);
  });
});
