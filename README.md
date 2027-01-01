<p align="center">
  <img src="docs/assets/social-preview.png" width="600">
</p>

# webtty

[![npm version](https://img.shields.io/npm/v/webtty)](https://www.npmjs.com/package/webtty)
[![CI](https://github.com/jesse23/webtty/actions/workflows/ci.yml/badge.svg)](https://github.com/jesse23/webtty/actions/workflows/ci.yml)

Terminal UI in the browser. Run CLI/TUI applications in a browser tab, across platforms. Terminal emulation by the terminal package of [Blood](https://github.com/anomalyco/blood), with a renderer and input layer derived from [ghostty-web](https://github.com/coder/ghostty-web).

- [Why webtty?](docs/awesome-web.md#terminal)
- [What changes in the terminal with version 3](docs/version-3.md)

```sh
npx webtty                 # open main session in the browser
npx webtty go [id]         # open a specific session by id
npx webtty help            # show all commands
```

`bunx webtty` does the same. To have `webtty` as a command:

```sh
npm install -g webtty      # or: bun add -g webtty
```

> This branch, `next`, is where version 3 is made. It is not on npm yet: the commands above still bring version 2, from [`main`](https://github.com/jesse23/webtty/tree/main). To try version 3, [run it from the repository](#run-version-3-from-the-repository).

## Systems

| System | Version |
|---|---|
| macOS 15 or later, on Apple silicon and Intel | 3 |
| Linux on arm64 and x64, any distribution, Alpine too | 3 |
| Windows, older macOS, other processors | 2: `npx webtty@2`, which needs Node or Bun to run |

Version 3 is one program. npm or Bun installs the one for your system, and it needs neither of them to run.

## Update from version 2

```sh
webtty stop                # closes all open sessions
npm install -g webtty@3    # or: bun add -g webtty@3
webtty
```

Your config and port stay. If you forget the stop, `webtty` tells you that the old server is still running and what to do. [What changes in the terminal](docs/version-3.md) is a short list.

Back to version 2, with the same config:

```sh
webtty stop
npm install -g webtty@2    # or: bun add -g webtty@2
```

## Run version 3 from the repository

Bun only builds the page, and the [GitHub CLI](https://cli.github.com), which has to be logged in, gets the program that CI built last for your system.

```sh
git clone -b next https://github.com/jesse23/webtty && cd webtty
bun install
bun run get:native
native/webtty/webtty       # the same commands as above: go, ls, stop, help ...
```

It uses the same config and port as version 2, so stop that first with `webtty stop`, which closes its sessions. CI keeps a program for 7 days. If there is none, build it, as below.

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
