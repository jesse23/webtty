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
bunx webtty                # open main session in the browser
bunx webtty go [id]        # open a specific session by id
bunx webtty help           # show all commands

# or with npx
npx webtty
npx webtty go [id]
npx webtty help
```

> **Windows**: use `npx` — `bunx` is not supported on Windows because `Bun.spawn({ terminal })` does not implement PTY on Windows yet.

## Development

Build emits source maps (`dist/**/*.js.map`), so you can debug against the built output directly — no minification, original TypeScript line numbers preserved.

```sh
bun run build
bun --inspect run dist/server/index.js
# or
node --inspect dist/server/index.js
```

### The native program

`native/webtty/webtty` is an experimental native version of the server and CLI for macOS and Linux. To work on the page with it, you need no compiler: this gets the newest one that CI built for your system, through the [GitHub CLI](https://cli.github.com), which has to be logged in.

```sh
bun run get:native
bun run build && HOME=$(mktemp -d) PORT=12346 bun run server:native
```

It then serves the page from `dist/`: after the next `bun run build`, reload the tab. The program can be older than the code in `native/` (the command prints its commit), and CI keeps it for 7 days.

`bun run build:native` builds it from your code, with the [Blood](https://blood-lang.org) compiler 0.0.30. Either one also lets `bun test` compare it with webtty 2.
