# Release Process

**Last Updated**: 2027-01-01

## Overview

Automated release pipeline for webtty using semantic-release. Conventional commit prefixes in PR titles drive version bumps post-merge to `main`. semantic-release determines the version, publishes to npm, creates a GitHub Release with release notes, and pushes a git tag. No manual versioning, no release commits, no extra files. Git tags are the sole version record.

webtty targets developers who already have Node.js or Bun installed. Distribution is via `npx webtty` — no separate download needed.

What is described below as the flow on `main` is that of version 2. Version 3 has its packages, and no step yet that publishes them.

## The branch `next`

Version 3 is made on `next`. Its server and CLI are a native program ([ADR 080](../adrs/080.architecture.native-program.md)). CI makes and tries its npm packages, but nothing may be published from there yet:

- `release.yml` runs on a push to `main` only, and `.releaserc.json` names only `main`.
- `"private": true` in `package.json` makes `npm publish` refuse, and semantic-release leaves npm out. It does not stop the tag and the GitHub Release, should this tree get to `main` with a `feat` or `fix`.

- Each package that `pack:npm` makes is `"private": true` as well, so `npm publish` refuses the finished `.tgz` too. The step that publishes will leave that out on purpose, before the packages are tried, so that what is published is what was tried.

## The packages of version 3

Decided in [ADR 082](../adrs/082.release-process.npm-packages.md).

| Package | Content |
|---|---|
| `webtty` | The launcher `bin/webtty`, a shell script. `optionalDependencies` names the packages below, each with exactly its own version |
| `@webtty/darwin-arm64`, `@webtty/darwin-x64`, `@webtty/linux-arm64`, `@webtty/linux-x64` | The program for that system, with `os` and `cpu`, and `THIRD_PARTY_LICENSES`, the licences of all that is in it |

Each also has `package.json`, `README.md` and `LICENSE`. All of it is in `scripts/npm-packages/`; the first part of the names is `SYSTEM_PACKAGE` in `packages.ts`, and nothing else has to change with it but this SPEC. `webtty` must have no `dist/client-browser.js`: a server of webtty 2 that still runs would serve it as its own page (ADR 080).

From the version to the packages:

1. **The version comes first,** as it is in the program: `WEBTTY_VERSION` is an input of `build:native`. CI uses `3.0.0-ci.<run>`. Without it a program says what `package.json` says, `0.0.0-development`.
2. **`native build`** builds the four programs, and `native` tests them, each on its system.
3. **`npm packages`** packs those files: `bun run pack:npm <version> <programs> <folder>`. It builds no program. It stops if a program is not of that version, which it reads in the file and, on its own system, asks the program, or if `npm pack` would put in a file too many or too few.
4. **`install`** takes the packed files to each system and to Alpine: `bun run try:npm <folder>`. A read-only registry on the machine has them as `latest` and passes on everything else to npm's. Each way to install gets a home of its own, and they run side by side: `npm install -g`, also with `--ignore-scripts`, `npx`, `bunx`, `bun add -g`, npm and Bun in a project, and an install without optional packages. Each then uses webtty: version, server, a session, a command in it, stop. Two more go from webtty 2.3.2, with its server running, to version 3 and back. On Windows npm and Bun have to refuse version 3 and leave version 2 in place.

## Principles

| # | Principle | Meaning |
|---|-----------|---------|
| 1 | Developers don't version | Merge to `main` with a conventional PR title — CI handles the rest. |
| 2 | Commit message is the changelog | PR title (squash merge commit message) is the changelog entry. No separate changeset files. |
| 3 | Git tags are the version record | `package.json` version stays at `0.0.0-development`. Tags are the source of truth. |
| 4 | Tag-only releases | No release commits pushed back to the repo. Clean one-commit-per-PR history. |

## Flow

```
PR                                   Post-Merge (main)
+----------------------------+        +------------------------------------------+
| lint, build, test, native  |   →    | semantic-release                         |
| (PR check workflow)        | squash | analyze commits → determine version bump |
+----------------------------+        | create GitHub Release + release notes    |
                                      | push git tag                             |
                                      +------------------------------------------+
```

### Developer Workflow

1. Open a PR to `main` with a conventional commit prefix in the title
2. Get review and approval
3. Squash merge — PR title becomes the single commit message on `main`
4. CI runs semantic-release post-merge:
   - `fix:` → patch bump (`0.1.0` → `0.1.1`)
   - `feat:` → minor bump (`0.1.0` → `0.2.0`)
   - `feat!:` / `BREAKING CHANGE:` → major bump (`0.1.0` → `1.0.0`)
   - `chore:`, `docs:`, `ci:`, `build:`, `test:` → no release
5. npm package published, GitHub Release created with tag and release notes

### Conventional Commit Prefixes

| Prefix | Bump | Example |
|--------|------|---------|
| `fix:` | Patch (0.0.x) | `fix: handle PTY exit on Windows` |
| `feat:` | Minor (0.x.0) | `feat: add config file support` |
| `feat!:` / `BREAKING CHANGE:` | Major (x.0.0) | `feat!: redesign WebSocket protocol` |
| `chore:`, `docs:`, `ci:`, `build:`, `test:` | No release | `chore: update dev deps` |

PRs that don't match a release prefix produce no release — no error, no tag.

## Pipeline Structure

### PR Check Workflow (`.github/workflows/ci.yml`)

Runs on every push to an open PR to `main` or `next`, each job with the same Bun. `lint` and `build` in the `oven/bun:1.5.0-alpine` container, `test` in `oven/bun:1.5.0-slim` (Debian), with zsh. `native build` builds the native program ([ADR 080](../adrs/080.architecture.native-program.md)) on macOS and Ubuntu runners, with Blood pinned by version and SHA-256. `native` runs the tests that compare it with webtty 2 and the end-to-end tests on each of the four systems, the latter on Alpine too. `npm packages` and `install` are described [above](#the-packages-of-version-3); they run beside `native`, not after it. No versioning.

### Release Workflow (`.github/workflows/release.yml`)

```yaml
on:
  push:
    branches:
      - main

jobs:
  release:
    runs-on: ubuntu-latest
    permissions:
      contents: write
      # npm trusted publishing: the npm login, so there is no npm token.
      id-token: write
    steps:
      - uses: actions/checkout@v7
        with:
          fetch-depth: 0
          persist-credentials: false
      - uses: oven-sh/setup-bun@v2
        with:
          bun-version: 1.5.0
      # semantic-release runs on Node and needs a newer one than Bun stands in for.
      - uses: actions/setup-node@v7
        with:
          node-version: 26
      - run: bun install --frozen-lockfile
      - run: bun run build
      - name: Strip dev scripts before publish
        run: bun scripts/clean-pkg-scripts.ts strip
      - name: Release
        env:
          GITHUB_TOKEN: ${{ secrets.GITHUB_TOKEN }}
        run: node_modules/.bin/semantic-release
      - name: Restore dev scripts after publish
        if: always()
        run: bun scripts/clean-pkg-scripts.ts restore
```

### Bun Version

CI, the release job and local development use the same Bun version, **1.5.0**. To change it, edit the `container:` line in `ci.yml`, `bun-version` in `ci.yml` and `release.yml`, `@types/bun` in `package.json`, and this SPEC.

semantic-release runs on Node, not Bun: version 26 needs Node 26.13 or later, and Bun 1.5.0 stands in for 26.12.1. The release job therefore installs Node 26.

### npm Login

The release logs in with npm trusted publishing, so there is no npm token to keep or renew: the job has `id-token: write`, and the package's settings on npmjs.com must name this repository and `release.yml` as a trusted publisher that may run `npm publish`. npm also requires `repository.url` in `package.json` to match this repository. A failed login stops the release before a tag is made.

## Configuration

### `.releaserc.json`

```json
{
  "branches": ["main"],
  "tagFormat": "v${version}",
  "plugins": [
    "@semantic-release/commit-analyzer",
    "@semantic-release/release-notes-generator",
    "@semantic-release/npm",
    "@semantic-release/github"
  ]
}
```

## Version Progression

```
main branch:
  v0.1.0   (feat: bootstrap terminal server)
  v0.1.1   (fix: handle PTY exit on Windows)
  v0.2.0   (feat: add config file support)
  v1.0.0   (feat!: redesign WebSocket protocol)
```

## GitHub Settings (one-time)

| Setting | Value | Why |
|---------|-------|-----|
| Squash merging | Enabled | PR title becomes the commit message semantic-release reads |
| Workflow permissions | Read and write | `GITHUB_TOKEN` needs to push tags and create releases |
| Trusted publisher (npmjs.com, package settings) | `jesse23/webtty`, `release.yml`, `npm publish` allowed | The npm login; see [npm Login](#npm-login) |

## Features

| Feature | Status | Reference |
|---------|--------|-----------|
| Automated versioning via conventional commits | ✅ | [ADR 003](../adrs/003.release-process.semantic-release.md) |
| npm publish on release | ✅ | [ADR 003](../adrs/003.release-process.semantic-release.md) |
| GitHub Release with release notes | ✅ | [ADR 003](../adrs/003.release-process.semantic-release.md) |
| Packages of version 3: launcher, one program per system, install tests | ✅ | [ADR 082](../adrs/082.release-process.npm-packages.md) |
| Publishing them | | |
