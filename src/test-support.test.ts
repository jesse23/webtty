// Self-tests of the server and route test harnesses, kept beside test-support/ because a
// test-support folder holds no *.test.ts (ADR 064).
import { describe, expect, test } from 'bun:test';
import { NDJSON, pinnedHeaders } from './test-support/route-harness';
import { waitForServer, waitForServerDown } from './test-support/server-harness';

describe('server-harness', () => {
  test('waitForServer throws when server never responds', async () => {
    await expect(waitForServer('http://127.0.0.1:1', 50)).rejects.toThrow(
      'Server did not start in time',
    );
  });

  test('waitForServerDown throws when server keeps responding', async () => {
    const realFetch = globalThis.fetch;
    globalThis.fetch = (async () => new Response('[]', { status: 200 })) as unknown as typeof fetch;
    try {
      await expect(waitForServerDown('http://127.0.0.1:1', 50)).rejects.toThrow(
        'Server did not shut down in time',
      );
    } finally {
      globalThis.fetch = realFetch;
    }
  });
});

describe('route-harness', () => {
  test('pinnedHeaders gives a sized, a chunked and an unframed reply the same content-length', () => {
    const own: [string, string][] = [['location', '/s/main']];
    const pinned = { location: '/s/main', 'content-length': '9' };
    expect(pinnedHeaders([...own, ['content-length', '9']], 9)).toEqual(pinned);
    expect(pinnedHeaders([...own, ['transfer-encoding', 'chunked']], 9)).toEqual(pinned);
    expect(pinnedHeaders([...own, ['date', 'x'], ['connection', 'close']], 9)).toEqual(pinned);
  });

  test('pinnedHeaders keeps a length the server sent, and the framing of the NDJSON stream', () => {
    expect(pinnedHeaders([['content-length', '5']], 9)).toEqual({ 'content-length': '5' });
    expect(pinnedHeaders(Object.entries(NDJSON), 9)).toEqual(NDJSON);
  });
});
