// One terminal session: its shell's PTY, its clients and event subscribers, the scrollback
// ring replayed to a joining client, and its output pacer. An object that owns the PTY
// lifecycle, moved out of the WebSocket handler with its order kept exactly (ADR 062, ADR 048);
// the registry of sessions is SessionStore in session-store.ts.
import { homedir } from 'node:os';
import type { Config } from '../../config';
import type { IntegrateShell, PtyProcess, SpawnPty } from '../../pty';
import { type FlowSocket, OutputPacer } from '../output-pacer';
import { WS_CLOSE } from '../ws/close-codes';
import { AnsweringTab } from './answering-tab';
import { InputModes } from './input-modes';
import { KittyStripper } from './kitty-stripper';
import { dropQueries } from './query-filter';
import { ReplaySizes, replayHeader, type SizedReplay } from './replay-sizes';
import { trimScrollback } from './scrollback-trim';
import { sessionBanner } from './session-banner';

/** What {@link Session.ensurePty} needs to start a shell, injected so tests need no real PTY. */
export interface PtySpawnDeps {
  /** Reads the config at spawn time, so an edited config file applies to the next shell (ADR 009). */
  loadConfig: () => Config;
  /** Spawns the shell: `spawnPty` from src/pty in production, a fake in tests. */
  spawnPty: SpawnPty;
  /** Adds the prompt marks to a zsh or bash (ADR 074), unless the config turns them off; none when omitted. */
  integrateShell?: IntegrateShell;
  /** Whether the PTY is ConPTY, which repaints the screen itself on a resize (ADR 077). */
  conpty?: boolean;
  /** The package runner (`bunx` or `npx`) the banner tells the user to run. */
  runner: string;
}

/**
 * How long the PTY keeps the size that makes a full-screen program redraw. Long enough for
 * the program to see it: one that finds its old size again may not draw at all.
 */
export const REDRAW_PAUSE_MS = 100;

/** The registry a session reports its shell's exit to; SessionStore implements it. */
export interface SessionExitHost {
  /** Unregisters the session, first thing on exit. */
  removeExited(id: string): void;
  /** Stops the server if no session is left; called once the clients' output is flushed. */
  notifyIfEmpty(): void;
}

/** A running (or recently created) terminal session; routes and sockets share it through SessionStore. */
export class Session {
  /** Unix timestamp (ms) when the session was created. */
  readonly createdAt = Date.now();
  /** The underlying PTY process, or `null` if no shell has been spawned yet (or it exited). */
  pty: PtyProcess | null = null;
  /** All currently connected PTY clients. */
  readonly clients = new Set<FlowSocket>();
  /** All currently connected event subscribers. */
  readonly subscribers = new Set<FlowSocket>();
  /**
   * The last `config.scrollback` characters of output, without kitty graphics data
   * (ADR 072), replayed when a client joins.
   */
  scrollback = '';
  /**
   * How many characters at the end of `scrollback` no tab has been sent: output that came
   * while none was connected. Its queries still wait for an answer (ADR 076).
   */
  private unsent = 0;
  /** The sizes the PTY had while it wrote `scrollback` (ADR 077). */
  private readonly sizes = new ReplaySizes();
  /** Puts back the size changed for a redraw; null when none is on its way. */
  private redraw: ReturnType<typeof setTimeout> | null = null;
  /** The input modes the output last set, restored ahead of the replay (ADR 070). */
  readonly inputModes = new InputModes();
  /** Keeps image data out of `scrollback`; the clients are sent the output as it is. */
  private readonly images = new KittyStripper();
  /** Paces PTY output to the clients by their acknowledgements (ADR 048). */
  readonly output = new OutputPacer(() => this.pty);
  /** The clients that are webtty tabs, and which of them answers queries (ADR 076). */
  private readonly tabs = new AnsweringTab<FlowSocket>((ws, data) => this.output.send(ws, data));

  /**
   * @param id - Unique session identifier; SessionStore.rename changes it.
   * @param baseDir - Working directory for the shell (default: the user's home).
   */
  constructor(
    public id: string,
    readonly baseDir: string = homedir(),
  ) {}

  /**
   * Adds a PTY client. `acks` is true for a client that connected with `?flow=1`; one
   * without it predates ADR 048 (a tab loaded before an upgrade) and is sent output unpaced.
   * Called before {@link ensurePty}, so the banner is paced like any other output.
   */
  attach(ws: FlowSocket, acks: boolean): void {
    this.clients.add(ws);
    this.output.add(ws, acks);
    if (acks) this.tabs.add(ws);
  }

  /** Removes a PTY client whose socket closed, dropping what was queued for it. */
  detach(ws: FlowSocket): void {
    this.clients.delete(ws);
    this.output.remove(ws);
    this.tabs.remove(ws);
  }

  /**
   * Greets a newly attached client. The first client spawns the shell and is sent the
   * banner, which starts the scrollback, then the shell is sent a newline so it prints a
   * prompt. A later client is sent the input modes the output has set (ADR 070), then the
   * scrollback, without the queries an earlier tab answered (ADR 076), and what joins it
   * to the live output (ADR 072), and only then resizes the PTY, or has a full-screen
   * program redraw if the size stays the same.
   *
   * @param ws - The client just passed to {@link attach}.
   * @param cols - The client's width, used for the spawn or the resize.
   * @param rows - The client's height.
   * @param deps - How to read the config and spawn the shell.
   * @param host - Told when the shell exits.
   * @param sized - Whether the client connected with `?sizes=1`: it is then told first which
   *   part of the replay was written at which size (ADR 077).
   */
  ensurePty(
    ws: FlowSocket,
    cols: number,
    rows: number,
    deps: PtySpawnDeps,
    host: SessionExitHost,
    sized = false,
  ): void {
    if (this.pty) {
      const { text, parts } = this.replayFor(ws);
      if (sized) this.output.send(ws, replayHeader(parts));
      if (text) this.output.send(ws, text);
      const same = this.sizes.is(cols, rows);
      this.resize(cols, rows);
      if (same && !deps.conpty && this.inputModes.alternateScreen) this.requestRedraw(cols, rows);
      return;
    }
    const config = deps.loadConfig();
    const limit = config.scrollback;
    const start =
      config.shellIntegration === 'detect'
        ? deps.integrateShell?.(config.shell, config.env)
        : undefined;
    const pty = deps.spawnPty({
      shell: config.shell,
      ...(start && { args: start.args }),
      cols,
      rows,
      term: config.term,
      colorTerm: config.colorTerm,
      cwd: this.baseDir,
      env: { ...config.env, ...start?.env },
    });
    this.pty = pty;
    this.sizes.resized(cols, rows);
    // The per-chunk hot path: append to the ring what is left without image data (the chunk
    // itself if it has no APC), note the input modes (a scan that returns at once for a
    // chunk with no ESC), and hand the whole chunk to the pacer.
    pty.onData((data: string) => {
      const kept = this.images.strip(data);
      if (kept) this.store(this.scrollback + kept, kept.length, limit);
      if (!this.tabs.present) this.unsent += kept.length;
      this.inputModes.observe(data);
      this.output.broadcast(data, (client, chunk) => this.tabs.view(client, chunk));
    });
    pty.onExit(() => this.handleExit(host));

    const banner = sessionBanner(deps.runner);
    this.output.send(ws, banner);
    this.store(banner, banner.length);
    pty.write('\n');
  }

  /** Writes what the user typed in `ws`, or its terminal's answers, to the PTY. */
  input(ws: FlowSocket, data: string): void {
    this.tabs.used(ws);
    this.pty?.write(data);
  }

  /** Resizes the PTY and notes the size for the replay. Throws if node-pty does. */
  resize(cols: number, rows: number): void {
    if (this.redraw) {
      // A joining tab sends its size again once it is open, which must not end the pause
      if (this.sizes.is(cols, rows)) return;
      this.cancelRedraw();
    }
    if (!this.pty) return;
    this.pty.resize(cols, rows);
    this.sizes.resized(cols, rows);
  }

  /**
   * Has a full-screen program draw its whole screen: it only writes what changes, so the
   * scrollback may have lost rows it drew long ago. A PTY given the size it has tells the
   * program nothing, so it is one row shorter for a moment. The replay's sizes leave that
   * out, as the clients keep theirs.
   */
  private requestRedraw(cols: number, rows: number): void {
    if (this.redraw || rows < 2) return;
    this.pty?.resize(cols, rows - 1);
    this.redraw = setTimeout(() => {
      this.redraw = null;
      try {
        this.pty?.resize(cols, rows);
      } catch {
        // node-pty refuses to resize a PTY that has exited
      }
    }, REDRAW_PAUSE_MS);
  }

  private cancelRedraw(): void {
    if (this.redraw) clearTimeout(this.redraw);
    this.redraw = null;
  }

  /**
   * Kills the shell and closes every client and subscriber with `code`; the API's delete
   * and the server's shutdown use it.
   */
  close(code: number, reason: string): void {
    this.pty?.kill();
    for (const client of this.clients) client.close(code, reason);
    for (const sub of this.subscribers) sub.close(code, reason);
    this.subscribers.clear();
  }

  /** Sends one published event line to every open subscriber (`POST /api/sessions/:id/events`). */
  broadcastEvent(line: string): void {
    for (const sub of this.subscribers) {
      if (sub.readyState === sub.OPEN) sub.send(line);
    }
  }

  /** Stores `text`, the scrollback with `added` characters at its end, cut to `limit`. */
  private store(text: string, added: number, limit = text.length): void {
    this.scrollback = trimScrollback(text, limit);
    this.sizes.stored(added, this.scrollback.length);
  }

  /**
   * What a joining client is sent, with the sizes it was written at: the input modes, the
   * scrollback, of which a tab answers the queries no tab was sent (ADR 076), and what joins
   * it to the live output (ADR 072).
   */
  private replayFor(ws: FlowSocket): SizedReplay {
    const sent = Math.max(0, this.scrollback.length - this.unsent);
    if (this.tabs.answers(ws)) this.unsent = 0;
    const { text, parts } = this.sizes.map(this.scrollback, (part, at) => {
      const end = Math.max(0, sent - at);
      return dropQueries(part.slice(0, end)) + part.slice(end);
    });
    const modes = this.inputModes.restore();
    const suffix = this.images.joinSuffix;
    if (parts.length > 0) {
      parts[0][0] += modes.length;
      parts[parts.length - 1][0] += suffix.length;
    }
    return { text: modes + text + suffix, parts };
  }

  /** The shell exited: unregister, close the subscribers, then flush and close the clients. */
  private handleExit(host: SessionExitHost): void {
    this.cancelRedraw();
    host.removeExited(this.id);
    for (const sub of this.subscribers) {
      if (sub.readyState === sub.OPEN) sub.close(WS_CLOSE.SESSION_GONE, 'shell exited');
    }
    this.subscribers.clear();
    this.pty = null;
    // A client behind the output is sent what is queued for it before it is closed,
    // so the last lines the shell wrote are not lost (ADR 048).
    this.output.end(WS_CLOSE.SESSION_GONE, 'shell exited').then(() => {
      host.notifyIfEmpty();
    });
  }
}

/**
 * Returns a plain JSON-safe representation of a session for API responses.
 *
 * @param s - The session to serialize.
 * @returns A JSON-safe object with session ID, creation timestamp, connection status, and PTY PID (or `null` if no PTY has been spawned yet).
 */
export function sessionToJson(s: Session) {
  return {
    id: s.id,
    createdAt: s.createdAt,
    baseDir: s.baseDir,
    connected: s.clients.size > 0,
    pid: s.pty?.pid ?? null,
  };
}
