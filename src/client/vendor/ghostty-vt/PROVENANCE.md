# Provenance

Ghostty's official libghostty-vt wasm, ReleaseSmall build, unpatched and not edited. MIT licence, Copyright (c) 2024 Mitchell Hashimoto, Ghostty contributors (see [LICENSE](LICENSE), copied from Ghostty at the release's commit). See [ADR 041](../../../../harness/adrs/041.client.libghostty-vt.md), [ADR 042](../../../../harness/adrs/042.client.official-vt-engine.md) and [ADR 077](../../../../harness/adrs/077.client.libghostty-vt-stable-releases.md).

- **`ghostty-vt-small.wasm`:** the stable release **1.1.0** of 2026-12-10: tag `vt-1.1.0` of [ghostty-org/ghostty](https://github.com/ghostty-org/ghostty), commit `58deb5fb92503433c9da25047f9e7932b0ef1a2c`. Downloaded from `https://release.files.ghostty.org/libghostty-vt/1.1.0/ghostty-vt-1.1.0-small.wasm` and renamed. It matches the release's `SHA256SUMS`, and `ghostty_build_info` reports `1.1.0`.
- **`ghostty-vt-small.wasm.minisig`:** the release's signature of that file, under its versioned name. It is Ghostty's minisign signature with the release key from Ghostty's `PACKAGING.md` (`RWQlAjJC23149WL2sEpT/l0QKy7hMIFhYdQOFy0Z7z7PbneUgvlsnYcV`, key id `F5787DDB42320225`).
- **`ghostty-vt-small.wasm.json`:** the sidecar: version, commit, source URL, size, sha256, signature source, public key, the signature's key id and trusted comment, licence, and the wasm's exports and `ghostty_build_info`.

Checked offline by `src/client/vendor/tests/ghostty-vt.test.ts` (size, sha256, signature, key) on every `bun test`, and by `bun scripts/update-ghostty-vt.ts --verify`. `scripts/build.ts` refuses to copy a wasm whose size or sha256 does not match the sidecar, and writes the licence to `dist/THIRD_PARTY_LICENSES`.

The wasm, signature, sidecar and `LICENSE` are written by `bun scripts/update-ghostty-vt.ts --version <x.y.z>` and are not edited by hand. An upgrade is a deliberate change: follow the steps in ADR 077 and update the release above.
