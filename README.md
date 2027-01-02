<p align="center">
  <img src="https://raw.githubusercontent.com/jesse23/webtty/main/docs/assets/social-preview.png" width="600">
</p>

# webtty

[![npm version](https://img.shields.io/npm/v/webtty)](https://www.npmjs.com/package/webtty)
[![CI](https://github.com/jesse23/webtty/actions/workflows/ci.yml/badge.svg)](https://github.com/jesse23/webtty/actions/workflows/ci.yml)

Terminal UI in the browser. Run CLI/TUI applications in a browser tab. One native program of about 2 MB, written in [Blood](https://github.com/anomalyco/blood), with Blood's own terminal engine.

- [Why webtty?](https://github.com/jesse23/webtty/blob/main/docs/awesome-web.md#terminal)

```sh
npx webtty                 # open main session in the browser
npx webtty go [id]         # open a specific session by id
npx webtty help            # show all commands

# or with bunx
bunx webtty

# or installed
npm install -g webtty      # or: bun add -g webtty
webtty
```

It runs on macOS 15 or later and on Linux, on arm64 and x64. On Windows and older macOS, use version 2: `npx webtty@2`.

## From version 2

```sh
webtty stop                # ends all sessions
npm install -g webtty@3    # or: bun add -g webtty@3
webtty
```

Your settings, commands and URLs stay. [What changes, and the way back](https://github.com/jesse23/webtty/blob/main/docs/version-3.md).

## Settings

They are in `~/.config/webtty/config.json`; `webtty config` opens it. [All settings](https://github.com/jesse23/webtty/blob/main/harness/specs/config.md#schema).

## Development

The page is TypeScript. Bun builds it, and the program needs the Blood compiler 0.0.30:

```sh
bun install && bun run build && bun run build:native
HOME=$(mktemp -d) PORT=12346 bun run server:native
```

Then open `http://localhost:12346`. [More, also without the compiler](https://github.com/jesse23/webtty/blob/main/docs/development.md).
