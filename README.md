<p align="center">
  <img src="docs/assets/social-preview.png" width="600">
</p>

# webtty

[![npm version](https://img.shields.io/npm/v/webtty)](https://www.npmjs.com/package/webtty)
[![CI](https://github.com/jesse23/webtty/actions/workflows/ci.yml/badge.svg)](https://github.com/jesse23/webtty/actions/workflows/ci.yml)

Terminal UI in the browser. webtty runs your shell, and any CLI or TUI application in it, in a browser tab. A session has a URL, and goes on when you close its tab.

```sh
npx webtty                 # or: bunx webtty
```

This starts the server and opens the session `main` in your browser.

- [Why webtty?](docs/awesome-web.md#terminal)
- [From version 2 to 3](#from-version-2-to-3)

webtty is one native program of about 2 MB, with the page built in. npm or Bun only installs it, and it needs neither of them to run. The server, the command line and the terminal engine are written in [Blood](https://github.com/anomalyco/blood):

| Part | Written in |
|---|---|
| The server and the command line | Blood, with its libraries for HTTP and terminals, and two small files in C |
| The terminal engine, which reads what programs print and keeps the screen, the scrollback and the cursor | Blood: its own library [`pkg/vt`](https://github.com/anomalyco/blood/tree/v0.0.30/pkg/vt). It runs in the page, as WebAssembly |
| The rest of the page, which draws the text and takes keys and mouse | TypeScript, as a browser needs JavaScript for that. The renderer and the input layer are derived from [ghostty-web](https://github.com/coder/ghostty-web) |

Ghostty's engine, which version 2 had, is gone.

## Systems

| System | Tested on |
|---|---|
| macOS 15 or later, on Apple silicon and Intel | macOS 15 |
| Linux on arm64 and x64, with glibc or musl | Ubuntu 24.04 on both, Alpine on x64 |

The page is tested in Chrome. For Windows and older macOS there is [version 2](#windows-and-older-macos).

## Install

`npx webtty` and `bunx webtty` need no install. To have `webtty` as a command:

```sh
npm install -g webtty      # or: bun add -g webtty
webtty
```

## Commands

| Command | What it does |
|---|---|
| `webtty` | Opens the session `main` |
| `webtty go [id]` | Opens a session, and makes it if it is new. With `--dir <path>`, a new one starts in that folder |
| `webtty ls [id]` | Lists the sessions, or those with `id` in their name |
| `webtty mv <id> <new-id>` | Renames a session |
| `webtty rm <id>` | Ends a session. After the last one the server stops |
| `webtty run <id>` | Starts a session without opening the browser |
| `webtty run <id> <cmd>` | Runs a command in the folder of a running session, and gives you its output and exit code |
| `webtty start`, `webtty stop` | Starts and stops the server. The stop ends all sessions |
| `webtty config` | Opens the config file in `$VISUAL`, `$EDITOR` or `vi` |
| `webtty key` | Shows what to write in `keyboardBindings` for a key that you press |
| `webtty help` | Lists the commands |
| `webtty --version`, `webtty --licenses` | Prints the version, or the licences of all that is in the program |

`webtty`, `go` and `run` start the server if it is not running; `run` with a command does not. An id has lower-case letters, digits, `-`, `_` and `.`. The page of a session is `http://127.0.0.1:2346/s/<id>`, and `http://127.0.0.1:2346` goes to the last one used. Several tabs can show the same session.

## Settings

They are in `~/.config/webtty/config.json`. All are optional; these are some of them:

```json
{
  "port": 2346,
  "shell": "/bin/zsh",
  "env": { "EDITOR": "vim" },
  "fontSize": 13,
  "scrollbackLines": 10000,
  "theme": { "background": "#1F2021", "foreground": "#E0E0E0" },
  "keyboardBindings": [{ "key": "enter", "mods": ["shift"], "chars": "\u001b\r" }]
}
```

| Setting | When a change counts |
|---|---|
| The page: font, colours, cursor, keys, mouse, clipboard | When you reload the tab |
| The shell: `shell`, `env`, `term` | In the next session |
| `port`, `host` | After `webtty stop` and a new start. Stop it before you change the port, or `webtty stop` does not find it |

[All settings](harness/specs/config.md#schema), with their defaults, and [key bindings](harness/specs/key-bindings.md).

The server listens on `127.0.0.1` only and refuses requests from other websites. It has no login: with another `host`, whoever reaches the port can use your shell.

## From version 2 to 3

**What changes.** The server is a native program and no longer needs Node or Bun. The page has a new terminal engine in place of Ghostty's; [the few things you may notice](docs/version-3.md) are listed.

**What stays.** Your config file with all settings, the port, the commands and the URLs. `webtty --licenses` is new.

**What is gone.** Windows and macOS before 15, for now [with version 2 only](#windows-and-older-macos). `?vt=` in the address of the page is ignored.

**Update.** Stop the old server first. This ends all sessions.

```sh
webtty stop
npm install -g webtty@3    # or: bun add -g webtty@3
webtty
```

If you forget the stop, `webtty` says that the running server has lost its page. Then run `webtty stop` and `webtty`. Reload tabs that were open.

Without an install, run `npx webtty stop`, then `npx webtty@3`; or `bunx webtty stop`, then `bunx webtty@3`. Plain `bunx webtty` can go on starting version 2 for a while, as Bun keeps it in its cache. Plain `npx webtty` starts the installed version, if there is one.

**Go back.** Your config works in both.

```sh
webtty stop
npm install -g webtty@2    # or: bun add -g webtty@2
webtty
```

### Windows and older macOS

Stay on version 2. It needs [Node](https://nodejs.org):

```sh
npm install -g webtty@2    # or, without an install: npx webtty@2
```

On Windows, `npm install -g webtty` and `npx webtty` end with the error `EBADPLATFORM`, "Unsupported platform", and Bun skips the package as an "unsupported platform". An installed version 2 stays as it is.

On an older macOS the install works, but `webtty` then says "version 3 needs macOS 15 or later". The command above brings version 2 back.

## Run it from the repository

You need Bun, which builds the page, and the [GitHub CLI](https://cli.github.com), logged in, which gets the program that CI built last for your system.

```sh
git clone https://github.com/jesse23/webtty && cd webtty
bun install
bun run get:native
native/webtty/webtty       # the same commands as above: go, ls, stop, help ...
```

It uses the same config and port as an installed webtty, so stop that first. CI keeps a program for 7 days. If there is none, build it, as below.

## Development

`native/webtty/` is the server and the CLI, in [Blood](https://blood-lang.org); `src/client/` is the page, in TypeScript.

**The page.** With any program from above, in a home and on a port of its own:

```sh
bun run build && HOME=$(mktemp -d) PORT=12346 bun run server:native
```

It serves the page from `dist/`: after the next `bun run build`, reload the tab. The program can be older than the code in `native/`; `get:native` prints its commit.

**The program.** With the Blood compiler 0.0.30, which `BLOOD` names if it is not in the `PATH`:

```sh
bun run build && bun run build:native
```

The page is then built in. `bun test` compares the program with webtty 2.

**The npm packages.** `bun run pack:npm` makes them from built programs, and `bun run try:npm` installs them with npm and Bun from a registry on your machine ([release process](harness/specs/release-process.md#the-packages-of-version-3)). Nothing can be published with either; for that see [Releasing](docs/releasing.md).
