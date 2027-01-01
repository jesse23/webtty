# Release Process

**Last Updated**: 2027-01-01

## Overview

Automated release pipeline for webtty using semantic-release. Conventional commit prefixes in PR titles drive version bumps post-merge to `main`. semantic-release determines the version, publishes to npm, creates a GitHub Release with release notes, and pushes a git tag. No manual versioning, no release commits, no extra files. Git tags are the sole version record.

webtty targets developers who already have Node.js or Bun installed. Distribution is via `npx webtty` — no separate download needed.

## The branch `next`

Version 3 is made on `next`. Its server and CLI are a native program ([ADR 080](../adrs/080.architecture.native-program.md)), and the npm packages for it do not exist yet, so nothing may be published from there:

- `release.yml` runs on a push to `main` only, and `.releaserc.json` names only `main`.
- `"private": true` in `package.json` makes `npm publish` refuse, and semantic-release leaves npm out. It does not stop the tag and the GitHub Release, should this tree get to `main` with a `feat` or `fix`.

`"private": true` goes again when the packages exist. The package of version 3 must have no `dist/client-browser.js`: a server of webtty 2 that still runs would serve it as its own page (ADR 080).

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

Runs on every push to an open PR to `main` or `next`, each job with the same Bun. `lint` and `build` in the `oven/bun:1.5.0-alpine` container, `test` in `oven/bun:1.5.0-slim` (Debian), with zsh. `native build` builds the native program ([ADR 080](../adrs/080.architecture.native-program.md)) on macOS and Ubuntu runners, with Blood pinned by version and SHA-256. `native` runs the tests that compare it with webtty 2 and the end-to-end tests on each of the four systems, the latter on Alpine too. No versioning.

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
