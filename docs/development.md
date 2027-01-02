# Development

## Run it from the repository

You need Bun, which builds the page, and the [GitHub CLI](https://cli.github.com), logged in, which gets the program that CI built last for your system.

```sh
git clone https://github.com/jesse23/webtty && cd webtty
bun install
bun run get:native
native/webtty/webtty       # the same commands as an installed one: go, ls, stop, help ...
```

It uses the same config and port as an installed webtty, so stop that first. CI keeps a program for 7 days. If there is none, build it, as below.

## Change it

`native/webtty/` is the server and the CLI, in [Blood](https://blood-lang.org); `src/client/` is the page, in TypeScript.

**The page.** With any program from above, in a home and on a port of its own:

```sh
bun run build && HOME=$(mktemp -d) PORT=12346 bun run server:native
```

It serves the page from `dist/`: after the next `bun run build`, reload the tab. The program can be older than the code in `native/`; `get:native` prints its commit.

CI compares the page of a pull request with the page before it, in Chrome. Here, with Chrome installed:

```sh
bun run test:page --base origin/next
```

It names each step after which the two are not the same, and where the pictures are. If you changed that on purpose, copy the entry it prints to `scripts/page-compare/intended.json` and write why ([ADR 084](../harness/adrs/084.architecture.page-comparison.md)).

**The program.** With the Blood compiler 0.0.30, which `BLOOD` names if it is not in the `PATH`:

```sh
bun run build && bun run build:native
```

The page is then built in. `bun test` compares the program with webtty 2.

**The npm packages.** `bun run pack:npm` makes them from built programs, and `bun run try:npm` installs them with npm and Bun from a registry on your machine ([release process](../harness/specs/release-process.md#the-packages-of-version-3)). Nothing can be published with either; for that see [Releasing](releasing.md).
