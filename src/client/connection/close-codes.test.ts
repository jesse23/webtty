import { expect, test } from 'bun:test';
import { CLOSE_CODE } from './close-codes';

// That the server closes with them is in native/webtty/tests/page-contract.test.ts.
test('the codes the tab closes on', () => {
  expect(CLOSE_CODE).toEqual({ SERVER_STOPPED: 1001, SESSION_GONE: 4001, FELL_BEHIND: 4003 });
});
