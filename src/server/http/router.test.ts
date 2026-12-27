// Tests for the ordered router: first match wins, RegExp groups become params, `*` matches
// any method, a request no route takes ends in a 404 (ADR 062), and a request the gate refuses
// ends in a 403 before the URL is read (ADR 071).
import { describe, expect, test } from 'bun:test';
import http from 'node:http';
import { Socket } from 'node:net';
import { recordResponse } from '../../test-support/response-recorder';
import type { RequestGate } from './request-gate';
import { ANY_PATH, createRouter, matchRoute, type Route, type RouteContext } from './router';

/** A request with `method` and `url`. */
function request(method: string, url: string): http.IncomingMessage {
  const req = new http.IncomingMessage(new Socket());
  req.method = method;
  req.url = url;
  return req;
}

/** A route that records its name and params into `log`. */
const route = (name: string, method: string, path: string | RegExp, log: string[]): Route => ({
  method,
  path,
  handle: ({ params }: RouteContext) => {
    log.push(`${name}(${params.join(',')})`);
  },
});

/** A gate that lets every request through, with no Origin. */
const open: RequestGate = () => ({ allowed: true, origin: null });
const corsCalls = [['setHeader', 'Vary', 'Origin']];

describe('matchRoute', () => {
  const log: string[] = [];
  const routes = [
    route('exact', 'GET', '/a', log),
    route('any', '*', '/a', log),
    route('re', 'POST', /^\/s\/([^/]+)\/(\w+)$/, log),
    route('all', 'OPTIONS', ANY_PATH, log),
  ];

  test.each<[string, string, string | null, string[]]>([
    ['GET', '/a', 'exact', []],
    ['PUT', '/a', 'any', []],
    ['POST', '/s/x/run', 're', ['x', 'run']],
    ['GET', '/s/x/run', null, []],
    ['OPTIONS', '/anything/at/all', 'all', []],
    ['GET', '/a/', null, []],
    ['GET', '/b', null, []],
  ])('%s %s → %s', (method, path, name, params) => {
    const match = matchRoute(routes, method, path);
    if (name === null) {
      expect(match).toBeNull();
      return;
    }
    expect(match?.route).toBe(routes[['exact', 'any', 're', 'all'].indexOf(name)]);
    expect(match?.params).toEqual(params);
  });

  test('an undefined method only matches `*` routes', () => {
    expect(matchRoute(routes, undefined, '/a')?.route).toBe(routes[1]);
  });
});

describe('createRouter', () => {
  test('the first matching route runs, and no later one', async () => {
    const log: string[] = [];
    const handler = createRouter(
      [route('first', 'GET', /^\/x\/(\d+)$/, log), route('second', 'GET', /^\/x\/(.*)$/, log)],
      open,
    );
    const { res, calls } = recordResponse();
    await handler(request('GET', '/x/42?q=1'), res);
    expect(log).toEqual(['first(42)']);
    expect(calls).toEqual(corsCalls);
  });

  test('the query string is not part of the pathname matched', async () => {
    const log: string[] = [];
    const { res } = recordResponse();
    await createRouter([route('a', 'GET', '/a', log)], open)(request('GET', '/a?x=/b'), res);
    expect(log).toEqual(['a()']);
  });

  test('no match is a 404 after the CORS headers', async () => {
    const log: string[] = [];
    const { res, calls } = recordResponse();
    await createRouter([route('a', 'GET', '/a', log)], open)(request('POST', '/a'), res);
    expect(log).toEqual([]);
    expect(calls).toEqual([...corsCalls, ['writeHead', 404], ['end', 'Not Found']]);
  });

  test('the handler receives the request, response and pathname, and is awaited', async () => {
    const seen: RouteContext[] = [];
    let finished = false;
    const handler = createRouter(
      [
        {
          method: '*',
          path: '/p',
          handle: async (ctx) => {
            seen.push(ctx);
            await Promise.resolve();
            finished = true;
          },
        },
      ],
      open,
    );
    const req = request('DELETE', '/p');
    const { res } = recordResponse();
    await handler(req, res);
    expect(finished).toBe(true);
    expect(seen).toEqual([{ req, res, pathname: '/p', params: [] }]);
  });

  test('a missing URL is treated as `/`', async () => {
    const log: string[] = [];
    const req = request('GET', '/');
    req.url = undefined;
    const { res } = recordResponse();
    await createRouter([route('root', 'GET', '/', log)], open)(req, res);
    expect(log).toEqual(['root()']);
  });

  test('a refused request gets a 403 with no CORS headers and runs no route', async () => {
    const log: string[] = [];
    const { res, calls } = recordResponse();
    const handler = createRouter([route('a', '*', ANY_PATH, log)], () => ({
      allowed: false,
      reason: 'no',
    }));
    // The URL does not parse: the gate answers before it is read.
    await handler(request('GET', '//['), res);
    expect(log).toEqual([]);
    expect(calls).toEqual([
      ['writeHead', 403, { 'Content-Type': 'text/plain' }],
      ['end', 'no'],
    ]);
  });

  test('an allowed origin is echoed before the route runs', async () => {
    const { res, calls } = recordResponse();
    const gate: RequestGate = () => ({ allowed: true, origin: 'http://localhost:3000' });
    await createRouter([], gate)(request('GET', '/'), res);
    expect(calls).toContainEqual([
      'setHeader',
      'Access-Control-Allow-Origin',
      'http://localhost:3000',
    ]);
  });
});
