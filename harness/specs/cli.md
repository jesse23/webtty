# SPEC: CLI

**Last Updated:** 2027-01-01

---

## Description

The `webtty` CLI controls a running webtty server over HTTP. It handles two concerns: server lifecycle (`start` / `stop`) and session management (attach, list, remove, rename sessions).

The CLI communicates with the server over HTTP, plus the session's WebSocket when `webtty run <id>` starts a PTY — no Unix sockets, no PID files. Whether the server is running is determined by a single question: does `GET /api/sessions` respond with a JSON array? Connection refused (or a non-webtty process on the same port) means not running.

## A server of another version

After an update without `webtty stop` the old server keeps running. The native program says so on stderr when `start`, `go` (also without arguments) or `run <id>` finds a server that runs already:

| The server | It says | `go` |
|---|---|---|
| Gives another version, and has its page | Both versions | Opens the page |
| Gives another version, and has lost its page | Both versions, and that the page is lost | Opens nothing, creates no session, exits with 1 |
| Gives the same version or none, and has lost its page | That the page is lost, probably by an update | The same |
| Gives the same version or none, and has its page | Nothing | Opens the page |

A second line names the way out, `webtty stop` and then `webtty start`, and that the stop closes all open sessions. The CLI never stops the server for this. Output and exit codes are otherwise as without the note.

`ls`, `rm`, `mv`, `stop` and `run <id> <cmd>` say nothing: they need no page and work on an old server as on a new one, and the stderr of `run <id> <cmd>` is the command's own. What an updated webtty 2 also loses is node-pty: shells that run go on, a new one does not start, and `run <id>` ends with 0 all the same, with the note. The reasons for asking about both the version and the page are in [ADR 080](../adrs/080.architecture.native-program.md).

## Commands

| Command | Description |
|---------|-------------|
| `webtty go [id]` | Start server if not running; attach to session (creates if new, reuses if exists); open in browser. Aliases: `a`, `attach`, `open` |
| `webtty ls [id]` | `GET /api/sessions` — list sessions; if `[id]` given, filter by substring match. Alias: `list` |
| `webtty rm <id>` | `DELETE /api/sessions/:id` — destroy session and its PTY; stops server if last session. Alias: `remove` |
| `webtty mv <id> <new-id>` | `PATCH /api/sessions/:id` — rename a session. Aliases: `move`, `rename` |
| `webtty run <id> [cmd]` | Start the PTY without a browser, or run a command in the session |
| `webtty stop` | `POST /api/server/stop` — server cleans up and exits |
| `webtty start` | Fork server, wait for `GET /api/sessions` to respond |
| `webtty` | No-arg entry point — start server if not running, then delegate to `webtty go main` |
| `webtty config` | Open `~/.config/webtty/config.json` in `$VISUAL` (falls back to `$EDITOR`, then `vi` on Unix / `notepad` on Windows) |
| `webtty help` | Show help — all commands |
| `webtty --version` | Print the version from `package.json` and exit. Alias: `-v` |

## No-arg entry point

`webtty` with no arguments:

1. Start the server if not already running
2. Delegate to `webtty go main` — create or reuse the `main` session and open it in the browser

This is the canonical quickstart: `npx webtty` or `bunx webtty` goes from zero to a browser terminal in one command.

## Help command

`webtty help` prints all commands. The `-h` / `--help` flag is not advertised but still works if users reach for it.

This makes the welcome banner's call-to-action (`Run \`bunx webtty help\` for more information.`) functional.

## Version flag

`webtty --version` (or `-v`) prints the version and exits; it is listed in `webtty help`. The version is read from the nearest `package.json` named `webtty` at runtime — not inlined at build time, because the release workflow builds before semantic-release bumps `package.json`. Dev checkouts report `0.0.0-development`. The same value is served by `GET /api/server/status` (see [webtty spec](webtty.md)).

## Config command

`webtty config` opens `~/.config/webtty/config.json` in the user's preferred editor:

1. Resolve editor: `$VISUAL` → `$EDITOR` → `vi` (Unix) / `notepad` (Windows)
2. Ensure the config file exists (first-run write happens on server startup, but `webtty config` may run before the server has ever started)
3. Spawn the editor with the config path, inheriting stdio so the terminal is fully handed off

The command exits when the editor exits.

## Code structure

`src/cli/index.ts` is the entry and `main.ts` the composition root; each command is a module under `src/cli/commands/` that takes its dependencies (`CliDeps`: the API client, config, output, exit, version, server control, browser opener, editor and TTY) as an argument ([ADR 063](../adrs/063.cli.command-modules.md)). See the [architecture SPEC](architecture.md) for the repo-wide layout and conventions.

The native build in `native/webtty/` has the same commands and output ([ADR 080](../adrs/080.architecture.native-program.md)).

## Features

| Feature | Description | ADR | Done? |
|---------|-------------|-----|-------|
| Server lifecycle | `webtty start` / `stop` — start and stop the server | [ADR 002](../adrs/002.cli.start-stop.md) | ✅ |
| Session management | `webtty go` / `ls` / `rm` / `mv` — attach, list, destroy, and rename sessions | [ADR 006](../adrs/006.cli.session-management.md) | ✅ |
| No-arg entry point | `webtty` — start server and open `main` session in browser | [ADR 011](../adrs/011.cli.config-and-help.md) | ✅ |
| Help and config | `webtty help` — show all commands; `webtty config` — open config in `$VISUAL`/`$EDITOR`/`vi` | [ADR 011](../adrs/011.cli.config-and-help.md) | ✅ |
| Help formatting | Description first, all-caps headings, aligned params, frequency-ordered commands, annotated usage lines | [ADR 011](../adrs/011.cli.config-and-help.md) | ✅ |
| Stop on last rm | `webtty rm` auto-stops the server when the last session is removed | [ADR 011](../adrs/011.cli.config-and-help.md) | ✅ |
| Run | `webtty run <id>` — start PTY without browser (auto-starts server + session); `webtty run <id> <cmd> [args...]` — run command headlessly, stream stdout/stderr, forward exit code | [ADR 029](../adrs/029.cli.exec.md) | ✅ |
| Version flag | `webtty --version` / `-v` — print the package version | — | ✅ |
| Server of another version | `start`, `go` and `run <id>` say when the running server is not of this version, and `go` opens no page it has lost; native program only | [ADR 080](../adrs/080.architecture.native-program.md) | ✅ |
