// Terminals for the comparison tests (test support): a client that keeps what it is sent, and a
// shell without prompt and echo, so the output is the same each time.
import crypto from 'node:crypto';
import net from 'node:net';
import { type Running, until } from './servers';

// The server types a line end first. It is read before echo goes off, so that it is echoed every time.
export const SHELL = `#!/bin/sh
read -r line
stty -echo -opost
printf 'READY'
while IFS= read -r line; do eval "$line"; done
`;

export class Client {
  ws: WebSocket;
  text = '';
  messages: string[] = [];
  code = 0;
  reason = '';
  acks: boolean;

  constructor(s: Running, pathAndQuery: string, acks = pathAndQuery.includes('flow=1')) {
    this.acks = acks;
    this.ws = new WebSocket(`ws://127.0.0.1:${s.port}${pathAndQuery}`);
    let chars = 0;
    this.ws.addEventListener('message', (e) => {
      const t = String(e.data);
      this.messages.push(t);
      this.text += t;
      chars += t.length;
      if (this.acks) this.ws.send(JSON.stringify({ type: 'ack', chars }));
    });
    this.ws.addEventListener('close', (e) => {
      this.code = e.code;
      this.reason = e.reason;
    });
    this.ws.addEventListener('error', () => {
      if (!this.code) this.code = -1;
    });
  }

  async has(part: string, ms = 5000) {
    // Only what is new is searched each time: some tests send many megabytes
    let from = 0;
    const found = () => {
      const has = this.text.includes(part, from);
      if (!has) from = Math.max(0, this.text.length - part.length + 1);
      return has;
    };
    await until(() => found() || this.code !== 0, ms);
    if (!this.text.includes(part))
      throw new Error(`no ${JSON.stringify(part)} in ${JSON.stringify(this.text.slice(-500))}`);
  }

  async closed(ms = 5000) {
    await until(() => this.code !== 0, ms);
    return [this.code, this.reason];
  }

  close() {
    this.ws.close();
    return this.closed();
  }
}

export const create = (s: Running, id: string) =>
  fetch(`${s.base}/api/sessions`, { method: 'POST', body: JSON.stringify({ id }) });

/** A session with its first tab, once the shell is ready. */
export async function open(s: Running, id: string, query = 'cols=80&rows=24&flow=1&sizes=1') {
  await create(s, id);
  const tab = new Client(s, `/ws/${id}/pty?${query}`);
  await tab.has('READY');
  return tab;
}

/** The request that opens a WebSocket by hand. */
export const upgrade = (path: string) =>
  `GET ${path} HTTP/1.1\r\nHost: localhost\r\nConnection: Upgrade\r\nUpgrade: websocket\r\n` +
  'Sec-WebSocket-Version: 13\r\nSec-WebSocket-Key: dGhlIHNhbXBsZSBub25jZQ==\r\n\r\n';

/** A client frame; `mask: false` and other first bytes make it a broken one. */
export function frame(
  first: number,
  body: Buffer | string,
  { mask = true, length = -1 } = {},
): Buffer {
  const data = Buffer.from(body);
  const n = length < 0 ? data.length : length;
  const bit = mask ? 0x80 : 0;
  const head =
    n < 126
      ? Buffer.from([first, bit | n])
      : n < 65536
        ? Buffer.from([first, bit | 126, n >> 8, n & 255])
        : Buffer.concat([Buffer.from([first, bit | 127]), big(n)]);
  if (!mask) return Buffer.concat([head, data]);
  const key = crypto.randomBytes(4);
  return Buffer.concat([head, key, data.map((b, i) => b ^ key[i % 4])]);
}

function big(n: number) {
  const b = Buffer.alloc(8);
  b.writeBigUInt64BE(BigInt(n));
  return b;
}

/** Sends `frames` through a WebSocket opened by hand; what ends it again. */
export async function sendFrames(s: Running, path: string, frames: Buffer[]): Promise<() => void> {
  const socket = net.connect(s.port, '127.0.0.1');
  socket.write(upgrade(path));
  await new Promise((resolve, reject) => socket.once('data', resolve).once('error', reject));
  for (const f of frames) socket.write(f);
  return () => socket.destroy();
}
