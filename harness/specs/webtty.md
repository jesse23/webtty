# SPEC: webtty

**Last Updated:** 2027-01-01

---

## Description

webtty runs CLI/TUI applications in a browser tab. Point a browser at a running webtty server and you get a full terminal — colors, cursor, resize, keyboard input — backed by a real PTY on the host machine.

The goal is zero client-side installation and full TUI support on any platform. webtty emulates the terminal with Ghostty's official libghostty-vt (WebAssembly, vendored and signature-checked), draws it with a canvas renderer and input layer derived from ghostty-web (vendored and maintained in this repo; see ADR 041 and ADR 047), and uses `@lydell/node-pty` for cross-platform PTY support.

**Persona:** Developers who want shell or TUI app access from any browser tab.

## Sessions

Sessions are PTY instances keyed by ID. Each session has a unique ID and a running PTY process. Sessions survive WebSocket disconnects but not server restarts (memory-only — webtty defers long-lived persistence to `tmux`/`screen`).

New sessions use the shell configured in `~/.config/webtty/config.json` (defaults to `$SHELL` on POSIX, `%COMSPEC%` on Windows). No per-session command override. A zsh or bash also gets prompt marks unless `shellIntegration` is `"none"` ([ADR 074](../adrs/074.server.shell-integration.md)).

### Session data model

```typescript
interface Session {
  id: string;         // URL-safe identifier (user-supplied or auto-generated)
  createdAt: number;  // Unix timestamp ms
  connected: boolean; // Whether at least one WebSocket client is currently attached
}
```

### Session lifecycle

```
                    WS connect                WS connect (more clients)
                   (PTY spawns)               (scrollback replayed)
                       │                             │
  POST /api/sessions   │   all clients disconnect    │
  ────────────────► [idle] ◄──────────────────── [active] ──► [active]
                       │                            │         clients: 1..N
                       │                            │
                       └──────────┬─────────────────┘
                                  │ DELETE / server stop / shell exit
                                  ▼
                              [removed]
```

Sessions survive client disconnects — the PTY keeps running while idle. Multiple clients can attach to the same session simultaneously; PTY output is broadcast to all.

### Output flow control

PTY output is paced per client by acknowledgements (ADR 048). A client that connects with `?flow=1` sends `{"type":"ack","chars":<total>}` as it parses output: the running count of characters (UTF-16 code units) since it connected, every 64 Ki characters and 100 ms after output stops.

| Rule | Value |
|------|-------|
| Client blocked (new output queued in order) | 2 Mi characters unacknowledged |
| Client unblocked (queue sent, coalesced into ≤ 64 Ki-character messages) | 512 Ki characters unacknowledged |
| PTY paused | while every client is blocked, if the PTY can pause (node-pty; `Bun.Terminal` cannot) |
| Client closed with `4003` (fell behind; it reconnects and gets the replay) | queue over 16 Mi characters |
| Legacy client (no `?flow=1`) | sent straight through; closed with `4003` once `bufferedAmount` passes 8 MB (under Bun the close frame is stuck behind the shim's 16 MB backlog and the tab sees `1006`; either way it reconnects to the replay) |

Scrollback replay and the banner count against the same window, sent in pieces of up to 64 Ki characters; what the replay queues is allowed on top of the 16 Mi limit. When the shell exits, each client is sent what is still queued for it, as its acknowledgements allow, before it is closed with `4001`; one that sends no acknowledgement for 2 s is closed at once. Frames are text frames.

A client that connects with `?sizes=1` is sent one JSON message ahead of the replay, `{"type":"replay","parts":[[chars,cols,rows],…]}`: which part of it the PTY wrote at which size (ADR 077). The client parses each part at that size. It is sent to every such client but the one that starts the shell, also when the replay is empty.

The replay can lack rows that a full-screen program drew long ago, as it only writes what changes. A client that joins at another size resizes the PTY, which makes the program redraw. At the same size the server makes the PTY one row shorter for 100 ms if the program is on the alternate screen, except on Windows, where ConPTY repaints itself (ADR 077).

Session IDs appear directly in the URL path (`/s/:id`), so they must be valid URL path segments:

- Allowed characters: `a-z`, `0-9`, `-`, `_`, `.`
- No uppercase, no spaces, no slashes, no percent-encoding required
- Length: 1–64 characters
- Auto-generated IDs: 8-character lowercase hex (e.g. `a3f2c1d0`)

## REST API

### Session endpoints

| Method | Path | Description |
|--------|------|-------------|
| `GET` | `/api/sessions` | List all sessions; connection refused = server not running |
| `POST` | `/api/sessions` | Create session; body `{ id?, baseDir? }`; auto-generates ID if omitted; `409` if ID exists; validates ID rules; `baseDir` must be an absolute path that exists on disk (default: `homedir()`) |
| `GET` | `/api/sessions/:id` | Get single session; `404` if absent |
| `PATCH` | `/api/sessions/:id` | Rename session; body `{ id }`; `409` if new ID exists; `404` if session absent; validates ID rules |
| `DELETE` | `/api/sessions/:id` | Kill PTY, close connected WebSocket, remove session; `204` with `X-Sessions-Remaining: <n>` header, or `404` |

### Server endpoints

| Method | Path | Description |
|--------|------|-------------|
| `GET` | `/api/server/status` | Server status; responds `200` with `{ version }` — the `package.json` version (`0.0.0-development` in dev checkouts) |
| `POST` | `/api/server/stop` | Graceful shutdown — kills all PTYs, closes WebSocket server, exits |

## Who may connect

Every HTTP request and WebSocket upgrade is checked by its `Host` and `Origin` headers before any route or handshake runs ([ADR 071](../adrs/071.server.request-origin-checks.md)). A refused one gets a plain-text `403`.

| Header | Allowed |
|--------|---------|
| `Host` | A loopback name or address (`localhost`, `*.localhost`, 127.0.0.0/8, `::1`), any IP address, the configured `host`, or the host of an `allowedOrigins` entry |
| `Origin` | None (CLI, curl, links), any loopback origin on any port, the same host and port as `Host`, or an `allowedOrigins` entry |

A cross-site load with no Origin that is not a navigation, such as an `<img>`, is refused too. The allowed Origin is echoed in `Access-Control-Allow-Origin`, never `*`. This keeps other websites out; it is not a login. Anyone who can reach the port without a browser has full access, and any site can still show webtty in an iframe.

## Code structure

The server, PTY, CLI and config code is organised as the [architecture SPEC](architecture.md) describes: `src/server/app.ts` (`createServer`) wires a `SessionStore`, an ordered route table and the WebSocket channels ([ADR 062](../adrs/062.server.composition.md)); the layers, dependency rules, size limits and test conventions for the whole repo are there ([ADR 059](../adrs/059.architecture.code-organisation.md)).

A native build of the server and CLI, in `native/webtty/`, has the same behaviour; its few differences are in [ADR 080](../adrs/080.architecture.native-program.md).

## Features

| Feature | Description | ADR | Done? |
|---------|-------------|-----|-------|
| Bootstrap | Full-screen terminal in a browser tab, single server, config-driven | [ADR 001](../adrs/001.webtty.bootstrap.md) | ✅ |
| Session management | Create, list, rename, and delete sessions over HTTP; sessions survive WebSocket disconnects but not server restarts | [ADR 004](../adrs/004.webtty.session-api.md) | ✅ |
| Default session | `GET /` redirects to last-used session, or creates `main` if none exists | — | ✅ |
| Multi-client sessions | Multiple browser tabs can attach to the same session; PTY output broadcast to all; scrollback replayed on reconnect | [ADR 007](../adrs/007.webtty.session-client.md) | ✅ |
| Config file | Shell, port, font, theme from `~/.config/webtty/config.json`; hot-reload on tab reload | [ADR 008](../adrs/008.webtty.config.md) | ✅ |
| Client integration (CLI → Web) | `POST /s/:id/publish` (one-shot or streaming JSON) + `ws /ws/:id/events` subscribe; channel active only while PTY is running; no extra process or port | [ADR 025](../adrs/025.server.channel.md) | ✅ |
| Session base directory | `POST /api/sessions` accepts `baseDir` (absolute path); PTY shell spawns there instead of `homedir()`; CLI `webtty [go [id]] --dir <path>` resolves and forwards it; ignored when attaching to an existing session | [ADR 028](../adrs/028.session.base-dir.md) | ✅ |
| Output flow control | Output paced per client by acknowledgements: in order at any client speed, bounded server buffers, PTY paused while every client is behind (node-pty), a client that falls 16 Mi characters behind is closed with `4003` and reconnects to the replay; avoids Bun's `ws` shim reordering and duplicating messages past 16 MB | [ADR 048](../adrs/048.webtty.output-flow-control.md) | ✅ |
| Shell integration | A session's zsh or bash gets OSC 133 prompt marks after the user's startup files, from scripts in the package; `shellIntegration: "none"` turns it off | [ADR 074](../adrs/074.server.shell-integration.md) | ✅ |
| Input modes on replay | A joining client is sent the input modes the output last set (bracketed paste, mouse and focus reporting, application cursor keys) ahead of the scrollback, so a reloaded tab still pastes into a full-screen app as one bracketed paste | [ADR 070](../adrs/070.webtty.replay-input-modes.md) | ✅ |
| Request origin checks | Requests and WebSocket upgrades from other websites, and DNS rebinding, are refused with `403` by a Host and Origin check; local apps on any localhost port keep working, others are listed in `allowedOrigins` | [ADR 071](../adrs/071.server.request-origin-checks.md) | ✅ |
| Scrollback without image data | The stored scrollback leaves out kitty graphics commands and never starts inside an escape sequence, so image data does not push text out and is not replayed; live output is unchanged | [ADR 072](../adrs/072.webtty.scrollback-without-images.md) | ✅ |
| One tab answers queries | Of a session's tabs, only the one opened or typed in last is sent the terminal queries in the output, and the replay leaves out those already sent to a tab, so tmux and shells get one answer | [ADR 076](../adrs/076.server.one-tab-answers-queries.md) | ✅ |
