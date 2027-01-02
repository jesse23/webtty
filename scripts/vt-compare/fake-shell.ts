// A shell for a server under comparison that does nothing by itself (object, ADR 080): the
// comparison writes its output, and reads what was typed and which sizes the terminal got.

import fs from 'node:fs';
import net from 'node:net';
import path from 'node:path';

const PROGRAM = path.join(import.meta.dir, 'fake-shell-program.ts');
const quoted = (text: string) => `'${text.replaceAll("'", "'\\''")}'`;

/** A question every terminal answers at once (DSR 5), and the answer: "no malfunction". */
const READY_QUESTION = '\x1b[5n';
const READY_ANSWER = '\x1b[0n';
/** How long a page may take to take in some output. */
const OUTPUT_MS = 20_000;

/** One terminal that runs the fake shell. */
export class FakeShell {
  private typed = '';
  private size?: string;
  private rest = '';

  constructor(private readonly socket: net.Socket) {
    socket.setEncoding('utf8');
    socket.on('error', () => {});
    socket.on('data', (text: string) => {
      const lines = (this.rest + text).split('\n');
      this.rest = lines.pop() ?? '';
      for (const line of lines) {
        if (line.startsWith('write ')) this.typed += JSON.parse(line.slice('write '.length));
        else this.size = line;
      }
    });
  }

  /**
   * Prints `text` and waits until the page has taken it in: a question goes after it, and its
   * answer is not kept.
   */
  async output(text: string): Promise<void> {
    this.socket.write(text + READY_QUESTION);
    const end = performance.now() + OUTPUT_MS;
    while (!this.typed.includes(READY_ANSWER)) {
      if (performance.now() > end) throw new Error('the page did not take in the output');
      await new Promise((resolve) => setTimeout(resolve, 5));
    }
    this.typed = this.typed.replace(READY_ANSWER, '');
  }

  /** How much came in since the last `take()`. */
  get received(): number {
    return this.typed.length + (this.size ? 1 : 0);
  }

  /**
   * What came in since the last call: all that was typed in one piece, since a terminal may
   * join or split it, then the size if it changed.
   */
  take(): string[] {
    const { typed, size } = this;
    this.typed = '';
    this.size = undefined;
    return [...(typed ? [JSON.stringify(typed)] : []), ...(size ? [size] : [])];
  }
}

/** The shells of all servers that have `command` as their shell, in the order they started. */
export interface FakeShells {
  /** Path of the program to configure as the shell. */
  command: string;
  started: FakeShell[];
  close(): void;
}

/** Writes the program into `folder` and waits for the shells that servers start with it. */
export async function fakeShells(folder: string): Promise<FakeShells> {
  const started: FakeShell[] = [];
  const server = net.createServer((socket) => started.push(new FakeShell(socket)));
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
  const { port } = server.address() as net.AddressInfo;
  const command = path.join(folder, 'fake-shell');
  const run = [process.execPath, PROGRAM, String(port)].map(quoted).join(' ');
  // Raw, so that every byte goes through as it is, both ways
  fs.writeFileSync(command, `#!/bin/sh\nstty raw -echo\nexec ${run}\n`, { mode: 0o755 });
  return { command, started, close: () => server.close() };
}
