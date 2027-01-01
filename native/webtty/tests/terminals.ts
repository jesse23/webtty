// Terminals for the comparison tests (test support): a client that keeps what it is sent, and a
// shell without prompt and echo, so the output is the same each time.
import { WebSocket } from 'ws';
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
    this.ws.on('message', (d) => {
      const t = d.toString();
      this.messages.push(t);
      this.text += t;
      chars += t.length;
      if (this.acks) this.ws.send(JSON.stringify({ type: 'ack', chars }));
    });
    this.ws.on('close', (code, reason) => {
      this.code = code;
      this.reason = reason.toString();
    });
    this.ws.on('error', () => {
      if (!this.code) this.code = -1;
    });
  }

  async has(part: string, ms = 5000) {
    await until(() => this.text.includes(part) || this.code !== 0, ms);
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
