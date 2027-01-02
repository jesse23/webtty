# Release Process

**Last Updated**: 2027-01-01

## Overview

webtty is released by GitHub Actions: as npm packages and as a GitHub release with a git tag. The version follows from the tags and the titles of the pull requests. Nobody writes a version into a file, and there are no release commits. People get it with `npx webtty`, `bunx webtty`, `npm install -g` or `bun add -g`.

This is the process of version 3. How to use it is in [Releasing](../../docs/releasing.md). Version 2 is released from its own tree, by semantic-release ([ADR 003](../adrs/003.release-process.semantic-release.md)): from `main` until `next` is merged there, and from a branch `2.x` after that.

## The packages of version 3

Decided in [ADR 082](../adrs/082.release-process.npm-packages.md).

| Package | Content |
|---|---|
| `webtty` | The launcher `bin/webtty`, a shell script. `optionalDependencies` names the packages below, each with exactly its own version |
| `@cd6oy/webtty-darwin-arm64`, `@cd6oy/webtty-darwin-x64`, `@cd6oy/webtty-linux-arm64`, `@cd6oy/webtty-linux-x64` | The program for that system, with `os` and `cpu`, and `THIRD_PARTY_LICENSES`, the licences of all that is in it |

Each also has `package.json`, `README.md` and `LICENSE`. All of it is in `scripts/npm-packages/`; the first part of the names is `SYSTEM_PACKAGE` in `packages.ts`, and nothing else has to change with it but this SPEC. `webtty` must have no `dist/client-browser.js`: a server of webtty 2 that still runs would serve it as its own page (ADR 080).

From the version to the packages:

1. **The version comes first,** as it is in the program: `WEBTTY_VERSION` is an input of `build:native`. A release gives its own to CI; for a pull request it is `3.0.0-ci.<run>`. Without it a program says what `package.json` says, `0.0.0-development`.
2. **`native build`** builds the four programs, and `native` tests them, each on its system.
3. **`npm packages`** packs those files: `bun run pack:npm <version> <programs> <folder> [commit]`. It builds no program. Only with a commit, which a release gives, can the packages be published; else they are `"private": true`. `SHA256SUMS` is written beside them, and its own checksum is an output of the job. It stops if a program is not of that version, which it reads in the file and, on its own system, asks the program, or if `npm pack` would put in a file too many or too few.
4. **`install`** takes the packed files to each system and to Alpine, and compares them with that checksum: `bun run try:npm <folder>`. A read-only registry on the machine has them as `latest` and passes on everything else to npm's. Each way to install gets a home of its own, and they run side by side: `npm install -g`, also with `--ignore-scripts`, `npx`, `bunx`, `bun add -g`, npm and Bun in a project, and an install without optional packages. Each then uses webtty: version, server, a session, a command in it, stop. Two more go from webtty 2.3.2, with its server running, to version 3 and back. On Windows npm and Bun have to refuse version 3 and leave version 2 in place.

## Channels

| Branch | Started by | Version | npm tag |
|---|---|---|---|
| `next` | By hand only | A beta of what `main` would release next: `3.0.0-beta.1`, `3.0.0-beta.2` … | `next` |
| `main` | Each push; a new major version by hand only | The first is 3.0.0. Then by the commits since the last release: breaking change → major, `feat` → minor, `fix`, `perf`, `revert` → patch, else no release | `latest` |
| `2.x` | Each push, with the workflow of version 2 | 2.3.3, 2.4.0 … | `release-2.x` |

- A breaking change is `!` after the type, as in `feat!:`, or a line `BREAKING CHANGE: …` in the text of the commit.
- A beta never changes `latest`; the release fails if it did.
- No version is released that is older than npm's `latest`, or a beta of one that is out. After a release on `main`, `main` has to be merged into `next`, not squashed: a beta looks for the tag of that release among the commits before it.
- A version with a higher major than npm's `latest` needs the input `major` with just that version: `-f major=3.0.0`, or `-f tag=v3.0.0` to finish it. Else `plan` stops, says so, and nothing is published.
- Other branches release nothing.

## The order of a release

Decided in [ADR 083](../adrs/083.release-process.safe-order.md). `.github/workflows/release.yml`, with its scripts in `scripts/release/`:

| Job | What it does | It may |
|---|---|---|
| `plan` | Works out the version, or what there is to finish | read |
| `ci` | All of `ci.yml` with that version: builds, tests, packs and installs it on every system | read |
| `systems` | Publishes the four system packages, each in a job of its own | log in to npm |
| `available` | Waits until npm shows all four | read |
| `tag` | Pushes the git tag, makes the GitHub release with the five packages and `SHA256SUMS` | write to the repository |
| `webtty` | Publishes `webtty`, if all four are there | log in to npm |
| `done` | Waits until npm shows `webtty`, with its tag on this version or a newer one | read |

Until `webtty` is published, `npx webtty` gives the version before.

- **The same files.** Each job compares the packages with the checksum from `ci`. It comes from the last job there, `all systems`, so without every job there is none, and nothing is published.
- **Again after a fault.** What is there is skipped if it is the same file; if one of the five is another file, nothing more is published. npm's answer does not count, only what npm then has.
- **npm shows a package only some minutes after it has taken it.** Until then it answers with 404, or with a version that nobody has published, `0.0.0-stage`. A job that publishes ends when npm has taken the package, and is not started again with the failed ones, so nothing is published twice. If npm refuses a version as one that it has, that is no fault. Who waits asks every 10 seconds, for up to 30 minutes each time: `available` for the four packages, `webtty` for them once more, `done` for `webtty` and then for its tag. A wrong answer in that time is asked again; another file ends it at once. Only when npm refuses an upload for some other reason is it asked for 20 seconds, and then the job fails.
- **`plan` does not go past what is open.** If the last tag of the branch has no `webtty` on npm, a run on the commit of the tag publishes that one, with the files of its GitHub release, and nothing else. On a later commit, which may be its repair, it stops and names the two ways: `-f tag=` finishes the version, `-f skip=` gives it up. If there are packages of a version without a tag, it stops and names the run to start again.
- **Never back.** If npm's tag is on a newer version, as when an old run is started again, nothing is published, and no git tag or GitHub release is made.
- **npm has to know `webtty`.** That it is not there, or has no `latest`, is an error and not an answer: these checks need it.
- **One release at a time,** in their order. None is ended or left out for a newer one.
- **No dependency is installed** in the jobs that may publish or write. They share no machine with `ci`, and take from it only the packages and their checksum. Bun comes from its own release each time, never from the cache, also in `ci.yml`: a dependency could have changed it there. The actions of `release.yml` are named by commit.

## Rehearsal

`bun test scripts/release` runs the jobs of `release.yml`, with the commands, conditions and values from that file, against a registry and a git remote on the machine: betas, 3.0.0 with and without a beta before it, a fix, a registry that shows a package only later, a fault at each step and the run that finishes it. `gh` and the programs are stand-ins, and `ci` is only the packing. It needs the licences from `bun run build`; in CI it runs in `npm packages`. It does not try npm's login, provenance or GitHub's rights.

## CI (`.github/workflows/ci.yml`)

Runs on every push to an open PR to `main` or `next`, and in each release. A draft waits for no Mac: it has no Mac jobs, packages and installs. `all systems` is green only if every job ran and succeeded. `lint` and `build` run in the `oven/bun:1.5.0-alpine` container, `test` in `oven/bun:1.5.0-slim` (Debian), with zsh. `native build` builds the native program ([ADR 080](../adrs/080.architecture.native-program.md)) on macOS and Ubuntu runners, with Blood pinned by version and SHA-256. `native` runs the tests that compare it with webtty 2 and the end-to-end tests on each of the four systems, the latter on Alpine too. `npm packages` and `install` are described [above](#the-packages-of-version-3); they run beside `native`, not after it.

### Bun Version

CI, the release and local development use the same Bun version, **1.5.0**. To change it, edit the `container:` lines and `bun-version` in `ci.yml`, `bun-version` in `release.yml`, `@types/bun` in `package.json`, and this SPEC.

### npm Login

The release logs in with npm trusted publishing, so there is no npm token to keep or renew: the jobs that publish have `id-token: write`, and the settings of each of the five packages on npmjs.com name this repository and `release.yml` as a trusted publisher that may run `npm publish`. npm also requires `repository.url` in `package.json` to match this repository, and adds the provenance by itself. A package has to exist before it can have a trusted publisher, so the first version of each is published by hand ([Releasing](../../docs/releasing.md#once-before-the-first-release)).

## Commit titles

PRs are squashed, so the title of a PR is the commit that counts, and a line of the release's text.

| Title | Release on `main` |
|---|---|
| `fix:`, `perf:`, `revert:` | Patch |
| `feat:` | Minor |
| `feat!:`, or `BREAKING CHANGE: …` in the text | Major |
| `chore:`, `docs:`, `ci:`, `build:`, `test:`, `refactor:` | None |

## GitHub and npm settings (one-time)

| Setting | Value | Why |
|---------|-------|-----|
| Squash merging | Enabled | The PR title becomes the commit that the version follows from |
| Trusted publisher (npmjs.com, settings of each of the five packages) | `jesse23/webtty`, `release.yml`, `npm publish` allowed | The npm login; see [npm Login](#npm-login) |

## Features

| Feature | Status | Reference |
|---------|--------|-----------|
| Version from commit titles, npm publish, GitHub release | ✅ | [ADR 003](../adrs/003.release-process.semantic-release.md), for version 3 [ADR 083](../adrs/083.release-process.safe-order.md) |
| Packages of version 3: launcher, one program per system, install tests | ✅ | [ADR 082](../adrs/082.release-process.npm-packages.md) |
| Publishing them in a safe order, betas, rehearsal | ✅ | [ADR 083](../adrs/083.release-process.safe-order.md) |
