# Provenance

Blood's terminal package `pkg/vt`, built to wasm with a small C wrapper of webtty's and a patch. MIT licence, Copyright (c) 2026 Anomaly (see [LICENSE](LICENSE)); [THIRD-PARTY-NOTICES.md](THIRD-PARTY-NOTICES.md) and [UNICODE-LICENSE.txt](UNICODE-LICENSE.txt) are Blood's own, for what its source takes from others. See [ADR 079](../../../../harness/adrs/079.client.blood-vt-engine.md).

- **`blood-vt.wasm`:** built from [anomalyco/blood](https://github.com/anomalyco/blood) **0.0.30**, commit `c28f09053cb2fdabfd3bd6ee6aa8222ad3614309`, with the compiler of the same release, `--release` and no other flags.
- **`blood-vt.wasm.json`:** the sidecar: release, commit, compiler flags, the versions of compiler and linker, size and sha256 of the wasm, and one sha256 over `patches/` and `wrapper/`.
- **`wrapper/`:** webtty's own. The package `vtwasm`, which exports `pkg/vt` as the C functions `vtw_*` that `ghostty-web/engine/blood/` calls.
- **`patches/pkg-vt.patch`:** the changes to `pkg/vt`, below.

All of it is checked offline by `src/client/vendor/tests/blood-vt.test.ts` on every `bun test` and by `bun scripts/build-blood-vt.ts --verify`. `scripts/build.ts` refuses a wasm that does not match.

## Build

```sh
bun scripts/build-blood-vt.ts --source <blood checkout> --blood <blood 0.0.30 compiler>
```

It builds in a temporary copy of the pinned commit and leaves the checkout as it is. The same source, compiler and linker give the same bytes; another linker may not. `BLOOD_WASM_LD` names the linker for wasm, else the script expects `wasm-ld` in the `PATH`. The sidecar records what both answered to `--version`. Do not edit the wasm, the sidecar or the licences by hand.

The committed wasm was built on macOS arm64 with these, of which the archives are the published ones:

| Tool | Answers to `--version` | sha256 |
|------|------------------------|--------|
| Compiler: `bin/blood` from `blood-0.0.30-macos-arm64.tar.gz` of the release | `blood 0.0.30 (#76630ce8, store vintage #0a10e4f8)` | archive `302e8fa1c7cdf15822870f8c4577eb7fd1f4796f06beedba6f545f2ac55007ed`, binary `f2e9986967b3ada0822e812c0e2bb3642258170ad10f06b35ed996df7ad625c8` |
| Linker: LLD inside Zig 0.17.1, called as `zig wasm-ld` by a one-line script | `LLD 22.1.8` | archive of Zig for macOS arm64 `75f1bc7a1e9852f17ec9a0c1895f767c4ec56d46bc8a834920eece1d0359dd8d`, `zig` `bb6397b497438ce9e9d0d668fbfb42e777082f2b0af87ab06dec5ec928e19df5` |

For a new Blood release, change `RELEASE` in the script, build, and mend the patch where it no longer applies. Then run `bun run test:blood` and Blood's own `blood test pkg/vt` on the patched tree.

## What the patch changes

Each point makes `pkg/vt` answer as libghostty-vt does, or gives the wrapper what it cannot reach from outside.

| File | Change |
|------|--------|
| `page/pool.blood` | The longest OSC is 8 MiB instead of 16 KiB, for clipboard writes |
| `terminal.blood` | One write can hold 65,536 events instead of 1024, so that the title after a long replay is not lost |
| `protocol/osc_ext.blood` | OSC 52 also takes base64 without its padding |
| `screen.blood` | The cursor keeps the DECSCUSR number, so that "default" can be told from "blinking block" |
| `modes.blood` | The mouse mode set last is the one in use, and resetting any of them turns reports off |
| `ops.blood` | Answers to DECID, DA3, DECXCPR, the DEC device status requests, `CSI 14/16/19 t` and DECRQM of five more modes; colour names in OSC 4, 10, 11 and 12; an OSC that is no clipboard write, text size, notification, drop or status is dropped from 2048 bytes on, so a title or a link cannot grow with the longest OSC |
| `ops.blood`, `screen/reflow.blood` | A new width sets the tab stops again, and both screens share them |
| `ops.blood` | `CSI 0 T` scrolls nothing, as in xterm and Ghostty |
| `host.blood` (new) | Trimming the scrollback to a number of rows, pushing rows into it, and a search that ignores case |

Ten of Blood's own tests expect the old behaviour and fail on the patched tree: the two on mouse modes, the one on strict OSC 52 padding, the one that wants no answer to `CSI 14 t` without a pixel size, the one that fills the event queue, the one that keeps a tab stop through a new width, and four that send a title, a link or a colour query of more than 2048 bytes.
