// A shell for a server under comparison that does nothing by itself (object, ADR 080): the
// comparison writes its output, and reads what was typed and which sizes the terminal got.

import fs from 'node:fs';
import net from 'node:net';
import path from 'node:path';

const PROGRAM = path.join(import.meta.dir, 'fake-shell-program.ts');
const quoted = (text: string) => `'${text.replaceAll("'", "'\\''")}'`;

/** One terminal that runs the fake shell. */
export class FakeShell {
  private log: string[] = [];
  private rest = '';

  constructor(private readonly socket: net.Socket) {
    socket.setEncoding('utf8');
    socket.on('error', () => {});
    socket.on('data', (text: string) => {
      const lines = (this.rest + text).split('\n');
      this.rest = lines.pop() ?? '';
      this.log.push(...lines);
    });
  }

  /** Prints `text`. */
  output(text: string): void {
    this.socket.write(text);
  }

  /**
   * What came in since the last call: all that was typed in one piece, since a terminal may
   * join or split it, then the size if it changed.
   */
  take(): string[] {
    const typed = this.log
      .filter((line) => line.startsWith('write '))
      .map((line) => JSON.parse(line.slice('write '.length)) as string)
      .join('');
    const size = this.log.filter((line) => line.startsWith('resize ')).pop();
    this.log = [];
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
