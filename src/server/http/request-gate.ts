// Puts the request policy in front of the server: the gate the router and the WebSocket
// upgrade ask first, and the 403 a refused upgrade gets (ADR 071). A service over loadConfig.
import type http from 'node:http';
import type { Duplex } from 'node:stream';
import type { Config } from '../../config';
import { checkRequest, type PolicySettings, type Verdict } from './request-policy';

/** Says whether a request may go on to the routes or the WebSocket handshake. */
export type RequestGate = (req: Pick<http.IncomingMessage, 'headers'>) => Verdict;

/**
 * The gate over the config file. A config that cannot be read allows no extra host or origin,
 * so a broken file never opens the server and local use goes on.
 */
export function createRequestGate(loadConfig: () => Config): RequestGate {
  const settings = (): PolicySettings => {
    try {
      return loadConfig();
    } catch (err) {
      console.error('[webtty] request check without config:', err);
      return { host: '', allowedOrigins: [] };
    }
  };
  return (req) => checkRequest(req.headers, settings);
}

/** Answers a refused upgrade with a plain HTTP 403 and closes its socket. */
export function rejectUpgrade(socket: Duplex, reason: string): void {
  socket.on('error', () => socket.destroy());
  socket.once('finish', () => socket.destroy());
  socket.end(
    [
      'HTTP/1.1 403 Forbidden',
      'Connection: close',
      'Content-Type: text/plain',
      `Content-Length: ${Buffer.byteLength(reason)}`,
      '',
      reason,
    ].join('\r\n'),
  );
}
