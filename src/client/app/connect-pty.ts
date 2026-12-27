// Step 7 of the client root (wiring, ADR 048, ADR 060): the PTY connection and what runs
// around a socket's creation, open, output and close. Kept apart from start-client.ts so
// the on-open sequence and the per-message order are tested on their own.

import { OutputAck } from '../connection/output-ack';
import { createOutputHandler, type OutputPipelineParts } from '../connection/output-pipeline';
import { PtyConnection } from '../connection/pty-connection';
import { type ReplayGrid, SizedReplay } from '../connection/sized-replay';
import type { ConptyResize } from '../layout/conpty-resize';
import type { Terminal } from '../vendor/ghostty-web';
import type { ClientEnv } from './browser-env';

/** The terminal as the connection's host uses it. */
export type PtyTerminal = Pick<
  Terminal,
  | 'cols'
  | 'rows'
  | 'wasmTerm'
  | 'syncCellPixelSize'
  | 'resyncFocus'
  | 'write'
  | 'keepView'
  | 'reset'
>;

/**
 * Puts back the colours the last PTY's programs changed (OSC 10/11/12) and reverse screen: a
 * reconnect after a lost connection keeps the terminal, and may reach a new PTY (ADR 073).
 */
export const RESET_COLORS = '\x1b]110\x1b\\\x1b]111\x1b\\\x1b]112\x1b\\\x1b[?5l';

/** The globals the connection uses. */
export type PtyEnv = Pick<
  ClientEnv,
  'window' | 'WebSocket' | 'setTimeout' | 'clearTimeout' | 'performance'
>;

/** The parts of other steps the connection calls into, as structural slices. */
export interface PtyParts {
  /** ReplayWindow: told of each new socket, then fed the output (ADR 053). */
  replay: OutputPipelineParts['replay'] & { connected(): void };
  /** Kitty graphics: fed the output, and started over on every open (ADR 032). */
  graphics: OutputPipelineParts['graphics'] & { reset(): void };
  smoothScroll: OutputPipelineParts['smoothScroll'];
  /** Behind ConPTY: told of each new socket, then resizes the terminal within the output (ADR 077). */
  conptyResize?: Pick<ConptyResize, 'connected' | 'output' | 'follow' | 'joined'>;
  /** The clipboard feature's `connected()`: hold OSC 52 writes until input (ADR 052). */
  connected(): void;
}

/**
 * Resizes the engine under the terminal for the replay: a `resize` of the terminal would be
 * sent to the PTY and paint every size.
 */
function replayGrid(term: PtyTerminal, conptyResize: PtyParts['conptyResize']): ReplayGrid {
  const resize = (cols: number, rows: number): void => {
    const engine = term.wasmTerm;
    engine?.resize(cols, rows);
    // Drops the size reports (mode 2048): the program had them when it was resized
    while (engine?.readResponse()) {}
  };
  return {
    resize,
    follow:
      conptyResize &&
      ((part, cols, rows, feed) =>
        conptyResize.follow(part, { cols, rows }, () => resize(cols, rows), feed)),
    keepView: (writes) => term.keepView(writes),
    restore: (cols, rows) => {
      // The server resizes ConPTY after the replay, which still prints at the last size
      if (conptyResize?.joined(cols, rows)) return;
      term.wasmTerm?.resize(term.cols, term.rows);
      // Sends the report of the size it has now, if a program still wants them
      term.syncCellPixelSize();
    },
  };
}

/** Builds the session's PTY connection and starts connecting. */
export function connectPty(
  sessionId: string,
  term: PtyTerminal,
  env: PtyEnv,
  parts: PtyParts,
): PtyConnection {
  const { replay, graphics, smoothScroll, conptyResize } = parts;
  const sizes = new SizedReplay(replayGrid(term, conptyResize));
  let reconnecting = false;
  const connection = new PtyConnection(
    sessionId,
    {
      size: () => ({ cols: term.cols, rows: term.rows }),
      created: () => {
        // The output starts with the session's replay: hold OSC 52 writes until input
        // (ADR 052), and ignore its bells and notifications until its last piece (ADR 053,
        // ADR 056)
        parts.connected();
        conptyResize?.connected();
        replay.connected();
        sizes.connected();
      },
      opening: () => {
        graphics.reset();
        // Before the replay, which sets again what the session's programs still have set
        if (reconnecting) term.write(RESET_COLORS);
        reconnecting = true;
      },
      // Focus changes while the socket was down were dropped: send the state the app's
      // mode 1004 now misses (ADR 053). After a reset the mode is off until the replay.
      opened: () => term.resyncFocus(),
      output: createOutputHandler({
        replay,
        sizes,
        graphics: conptyResize
          ? {
              // The replay has the repaints of earlier resizes, which a resize that is on its
              // way must not take for its own
              feed: (data) =>
                sizes.replaying
                  ? graphics.feed(data)
                  : conptyResize.output(data, (part) => graphics.feed(part)),
            }
          : graphics,
        smoothScroll,
        now: () => env.performance.now(),
      }),
      write: (data) => term.write(data),
      reset: () => term.reset(),
      closeWindow: () => env.window.close(),
    },
    {
      ...env,
      location: env.window.location,
      // Each socket's own ack, on the env's clock (ADR 048)
      createAck: (send) =>
        new OutputAck(send, {
          set: (fn, ms) => env.setTimeout(fn, ms),
          clear: (handle) => env.clearTimeout(handle as number),
        }),
    },
  );
  connection.connect();
  return connection;
}
