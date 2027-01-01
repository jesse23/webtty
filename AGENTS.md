# Agent Guide

<!-- awc harness start -->

## Process

Follow [harness/references/development.md](harness/references/development.md) for when SPECs and ADRs are required and how to document changes.

If a conflicting process exists in this project, stop — ask the user to consolidate and update this file before proceeding.

<!-- awc harness end -->

This is `webtty` — a web TTY for running CLI/TUI applications in a browser tab, across platforms.

## Repo Structure

```
webtty/
├── harness/
│   ├── specs/                   # living specs; specs/architecture.md maps the code
│   ├── adrs/                    # architecture decision records, one flat sequence
│   └── references/              # development.md, the process; synced, do not edit here
├── docs/                        # public pages and images
├── src/                         # cli/, server/, pty/, config/, client/ (tree in specs/architecture.md)
├── native/webtty/               # the same server and CLI as one native program (ADR 080)
├── scripts/                     # build, architecture and coverage checks, comparison with webtty 2
└── README.md
```

## Verify

Tests do not show that a change works in the browser. Check it there, and report what was not checked.

- Never run `webtty stop` to test: the server on port 2346 may hold the user's open terminals.
- Run your build beside it, with its own port and home, so it has its own config:

  ```
  bun run build && HOME=$(mktemp -d) PORT=12346 bun dist/server/index.js
  ```

- Open `http://localhost:12346`, and stop that process when done. It also stops by itself when its last shell exits.
- Restart it after each build: a running server keeps the old code.

## Rules

- **ADRs are one flat sequence** — the next number after the highest; refer to one as `ADR 077`. Never renumber.
- **Match existing patterns** — read 2-3 similar files before writing new ones.
- **Don't create docs unprompted** — no SPECs or ADRs unless the work warrants one.
- **Pin dependencies** — no `^` or `~` ranges. Exact versions only.
