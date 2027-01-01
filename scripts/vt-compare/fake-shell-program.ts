// What runs in the terminal of a FakeShell (entry, ADR 080): prints what the comparison sends over
// a local connection, and tells it what is typed and how large the terminal becomes.

import net from 'node:net';

const socket = net.connect(Number(process.argv[2]), '127.0.0.1');
const tell = (line: string) => socket.write(`${line}\n`);
const decoder = new TextDecoder();

// The line end that the server types may or may not have been echoed by now. No reset (`ESC c`):
// that would undo what the page of webtty 2 has set in its engine.
process.stdout.write('\x1b[H\x1b[J');
process.on('SIGWINCH', () => {
  const [cols, rows] = process.stdout.getWindowSize();
  tell(`resize ${cols}x${rows}`);
});
process.stdin.on('data', (bytes: Buffer) => {
  tell(`write ${JSON.stringify(decoder.decode(bytes, { stream: true }))}`);
});
socket.on('data', (bytes) => process.stdout.write(bytes));
socket.on('close', () => process.exit());
