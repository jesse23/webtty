import { afterAll, beforeAll, describe, expect, test } from 'bun:test';
import { type Running, ready, startServer } from '../../native/webtty/tests/servers';
import { benchSessionId, createSession, deleteSession } from './session-api';

/** What the server takes as a session ID. */
const VALID_ID = /^[a-z0-9._-]{1,64}$/;

describe('benchSessionId', () => {
  test('a slug of the parts and the time, valid as a session ID', () => {
    const id = benchSessionId(['after', 'claude-classic', 'wheel', 2], 36 ** 3);
    expect(id).toBe('bench-after-claude-classic-wheel-2-1000');
    expect(id).toMatch(VALID_ID);
  });

  test('folds labels that are not ID characters and stays short', () => {
    const id = benchSessionId(['localhost:3001', 'X'.repeat(80)], 0);
    expect(id.startsWith('bench-localhost-3001-x')).toBe(true);
    expect(id).toMatch(VALID_ID);
  });
});

// Against the program (ADR 064, ADR 080).
// The tests share one server and run in order.
describe.skipIf(!ready)('createSession and deleteSession', () => {
  let live: Running;
  const id = benchSessionId(['test', 'session-api'], 0);

  beforeAll(async () => {
    live = await startServer('native');
  });

  afterAll(() => live?.stop());

  test('creates the session and gives the page that opens it', async () => {
    const session = await createSession(live.base, id);
    expect(session).toEqual({ base: live.base, id, url: `${live.base}/s/${id}` });
    expect((await fetch(`${live.base}/api/sessions/${id}`)).status).toBe(200);
  });

  test('a session that cannot be created throws with the API call', async () => {
    await expect(createSession(live.base, id)).rejects.toThrow(`POST ${live.base}/api/sessions`);
  });

  test('deleting a missing session is fine', async () => {
    const missing = { base: live.base, id: 'bench-missing', url: `${live.base}/s/bench-missing` };
    await deleteSession(missing);
  });

  test('deletes the session', async () => {
    await deleteSession({ base: live.base, id, url: `${live.base}/s/${id}` });
    expect((await fetch(`${live.base}/api/sessions/${id}`)).status).toBe(404);
  });
});
