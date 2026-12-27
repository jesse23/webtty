# SPEC: Kitty Graphics

**Last Updated:** 2026-12-27

---

## Description

Display images from PTY programs using the
[kitty graphics protocol](https://sw.kovidgoyal.net/kitty/graphics-protocol/),
which the wasm32 libghostty-vt build leaves out ([ADR 041](../adrs/041.client.libghostty-vt.md)).
The client intercepts the protocol's APC sequences before they reach the
terminal, decodes the images itself, and draws them on an overlay canvas above
the terminal canvas.

Primary target for the POC: full-window streaming apps such as
[terminal-browser](https://github.com/zenbu-labs/terminal-browser) (standalone
mode), plus `kitten icat`-style single images. See
[ADR 032](../adrs/032.client.kitty-graphics-overlay.md) for the decision and
the rejected alternatives.

## Data flow

```
PTY ──► server ──► WebSocket ──► ws.onmessage
                                    │
                        KittyGraphics.feed(data)   (features/kitty/graphics/kitty-graphics.ts)
                          │            │
                     text segments   APC commands
                          │            │
                  term.write(text)   handle(cmd)  ──► placements table
                          ▲            │                    │
                          └─ cursor ───┘                    ▼
                          advance / reply                overlay canvas
                                         (features/kitty/graphics/overlay-canvas.ts)
replies (a=q OK) ──► ws.send ──► PTY
```

Size queries (`CSI 14t/16t/18t`) are text: they reach the terminal, and Ghostty
answers them (see Replies).

Text before an APC is written first, so the cursor position read when the
command is handled is exact.

## Protocol support

| Feature | POC |
|---------|-----|
| `a=T` transmit + display, `a=t` transmit, `a=p` place (replies `OK` when an id was given; may follow `a=t` immediately, the placement waits for the decode) | ✅ |
| `a=d` delete: `a`/`A` (all), `i`/`I` (by id, optional `p`), `n`/`N` (by number, optional `p`), `r`/`R` (ids `x` to `y`); the upper-case ones also free the images left with no placement; no reply on success, as the protocol defines none | ✅ |
| `a=q` query, and feature queries (`a=q,e=<action>`), answered with the supported keys | ✅ |
| `t=d` direct transmission, chunked with `m=` | ✅ |
| `t=f` / `t=t` / `t=s` (file, temp file, shared memory) | ❌ answered with error so clients fall back to `t=d` |
| `f=24` RGB, `f=32` RGBA, `f=100` PNG | ✅ |
| `o=z` zlib compression | ✅ |
| `f=100` + `o=z` with `a=T` / `a=p` | ⚠️ needs `C=1`: the size is unknown until the decode, and the cursor must move at this point in the stream. Rejected with `EINVAL` otherwise; `a=t` alone and `a=p` after the decode finished are fine |
| `i` / `p` replace semantics (re-sending an image id replaces it) | ✅ |
| `C=1` cursor stays; `C=0` cursor moves past image | ✅ |
| `c`/`r` cell sizing, `x`/`y`/`w`/`h` source rect, `X`/`Y` offset | ✅ |
| `q=1` / `q=2` reply suppression | ✅ |
| Unicode placeholders (`U=1`), see below | ✅ |
| Relative placements (`P`, `Q`) | ❌ (`EINVAL` with `U=1`) |
| Animation (`a=f`, `a=a`, `a=c`) | ❌ |
| `z` layering under text | ❌ (always above) |
| Other delete targets (`d=c`, `d=p`, `d=x`, ...) | ❌ ignored |

## Unicode placeholders

`U=1` on `a=p` or `a=T` makes a *virtual placement* ([ADR 075](../adrs/075.client.kitty-unicode-placeholders.md)): it draws nothing and moves no cursor, it only says that the image is `c` x `r` cells big. The image shows wherever the text has U+10EEEE cells that name it, so it follows the text through scrolling, erasing, reflow, the alternate screen and redraws by tmux.

| Part of the cell | Meaning |
|---|---|
| Foreground colour | Low 24 bits of the image id: a 256-colour index or an RGB value |
| Underline colour | Placement id; 0 or unset takes the image's oldest virtual placement |
| First and second mark | Row and column in the image's cell grid |
| Third mark | High byte of the image id |
| Background colour | Shown around the image and through its transparent parts |

- **Missing marks** are inherited from the placeholder cell directly on the left, if it has the same colours and, by the marks that are there, is the cell just before; otherwise they are 0.
- **Fitting:** the image, or its source rectangle, is scaled into the `c` x `r` cells with its aspect ratio kept, and centred. Without `c` or `r` the size follows from the image.
- **No glyph is ever drawn for U+10EEEE.** An image that is unknown, evicted, still decoding or lost in a reconnect leaves blank cells; it appears when it is there.
- **Lifetime:** a virtual placement goes with its image, when the image id is sent again, and with the deletes by id, number or range. `d=a`, `d=A`, a screen clear and the alternate screen leave it.
- **Order:** these images are drawn over the text and under placed images.
- **Cost:** with no virtual placement the overlay does not look at the text. With one, it reads the rows in view after each change and repaints only if what it draws changed.
- **tmux** unwraps its passthrough (`allow-passthrough on`) before webtty sees it, so nothing here handles it. A wrapped command that arrives anyway is ignored. Checked with written-out tmux output, not with tmux itself.

## Replies

Written back to the PTY over the WebSocket:

- `ESC _ G i=<id>[,p=<pid>] ; OK ESC \` — success, when the command carried an
  image id (`i` or `I`) and `q` did not suppress it.
- `ESC _ G i=<id> ; E<CODE>:<message> ESC \` — failure.
- `ESC _ G i=<id>,e=<action>[,<key>=<value>...] ; OK ESC \` — a feature query: the keys it asked about that are supported for the action. Without `e` the action is not supported.

Window size queries are answered by Ghostty, not by the client: `CSI 14 t`,
`16 t`, `18 t` and `19 t` and mode 2048, from the cell size `terminal.ts` passes
it (`OPT_SIZE`, [ADR 042](../adrs/042.client.official-vt-engine.md)). Until
[ADR 047](../adrs/047.client.official-engine-only.md) the client answered
`14/16/18 t` itself on the Coder engine.

Pixel sizes are device pixels, matching what kitty and Ghostty report. The cell size is `round(cssCell × devicePixelRatio)` (`deviceCellPixels`, the same as `deviceCellSize` in `features/kitty/protocol/cell-geometry.ts` that frames are scaled by) and the text-area size is `cols × cell`, so the numbers a program derives always agree with each other, including at fractional ratios.

## Limits

A PTY program controls what the client allocates, so each of these is checked
before the work is done, and a violation is answered with `EINVAL` and nothing
is kept:

| Limit | Value | Checked |
|-------|-------|---------|
| Encoded bytes in one transmission (all `m=1` chunks together) | 64 MiB | as chunks arrive; the rest of the chunks are swallowed |
| Bytes in one APC sequence | 64 MiB | while splitting. Only its start is kept, so the command can still be answered with `EINVAL`, and none of the payload reaches the terminal as text. Like any control string it ends at ST, or at CAN / SUB, which is the way out of one that is never terminated |
| Pixels in one image | 32M (128 MiB as RGBA) | from `s` x `v` / the PNG header before decoding, and from the header of what a compressed PNG inflates to |
| Inflated size | exactly `s x v x bytes-per-pixel` for raw pixels, 64 MiB for a PNG | while inflating, which stops early |
| Decoded bytes across all images, including decodes still running | 512 MiB | a transmission reserves its encoded payload plus its RGBA output (the worst case for a compressed PNG, whose size is unknown) before decoding starts. Stored images are dropped, oldest first, to make room; if it still does not fit the transmission is refused with `EINVAL`. After a decode, oldest images are dropped first and the newest transmission is kept |
| Images kept | 256 | on transmit; oldest dropped first |

Raw images need positive integer `s` and `v`. An uncompressed PNG's header is
checked in full (signature, a 13-byte IHDR as the first chunk, dimensions of 1
to 2^31 - 1) before its size is used to move the cursor.

## Replies to transmissions

Every transmission that carries an image id gets a reply, once its decode has
finished, unless `q` suppresses it: `OK` on success, an error on failure. That
includes one that was superseded by a newer transmission of the same id (`OK`:
it was valid) and one whose image was evicted or deleted before it finished
(`EINVAL`). The exception is a decode that was running when the stream was
reset: nobody is waiting for it any more.

A newer transmission of an id replaces the image. While it decodes, an older
one that finishes first is shown, so a stream of frames is not blank whenever
decoding lags behind; a bitmap never replaces one from a newer transmission.
Placements are sized from the latest transmission, never from a bitmap held
over from the previous one.

## Reconnect

`KittyGraphics.reset()` runs when the WebSocket opens. It discards the parser
state (a connection can drop mid-APC), drops all images and placements, and
invalidates decodes still running: a decode that finishes afterwards neither
installs its bitmap nor replies into the new stream, even if the new stream
reuses the same image id.

The replay carries no image data. The server keeps kitty graphics commands out
of the scrollback it stores ([ADR 072](../adrs/072.webtty.scrollback-without-images.md),
`src/server/sessions/kitty-stripper.ts`); live output is sent as it is. For an
image shown with `a=T` and `C=0`, a short command stays that moves the cursor
as the image did and draws nothing. A client that joins in the middle of a
graphics command is sent `ESC _ X` after the replay, so the splitter drops the
rest of the payload as an APC that is not a graphics one.

## Source layout

```
src/client/
  features/kitty/
    protocol/        ← pure, one concern per file, each with its x.test.ts (100% lines):
      apc-splitter.ts      APC sequences out of the PTY stream, with the size limit
      apc-command.ts       key=value parser (parseKittyApc) and num()
      chunk-assembler.ts   m=1 chunk reassembly, with the transmission cap
      kitty-reply.ts       the reply builder, honouring q=1 / q=2
      png-size.ts          PNG IHDR width and height, from bytes or base64
      cell-geometry.ts     device cell size, per-axis scale, cells an image covers
      control-scanner.ts   sequences that clear placements, across chunk boundaries
      feature-query.ts     the supported keys a feature query (a=q,e=...) is answered with
      placeholder-runs.ts  placeholder cells of a row → image cells, with the inheritance rules
      rowcolumn-diacritics.ts  the marks that number rows and columns, from Unicode data
    graphics/        ← browser side, one part per file, each with its x.test.ts:
      kitty-graphics.ts    the facade: feed(), command routing, replies, reset/clear/dispose
      kitty-limits.ts      image count, pixel, byte and transmission limits
      kitty-error.ts       the error a refused command is answered with
      kitty-terminal.ts    the slice of the terminal it reads: cell size, scrollback, scale
      image-decoder.ts     pre-decode checks and base64 / zlib / PNG / raw decode (deps injected)
      image-store.ts       images by id in recency order, the byte budget, eviction
      placements.ts        the table of images placed on the screen
      virtual-placements.ts  the table of U=1 placements
      placement-tables.ts  both tables: shared ids, deletes, change reports
      placeholder-geometry.ts  rows of runs → blocks, and the part of the image each shows (pure)
      placement-geometry.ts  placement record, cursor advance, draw rectangle (pure)
      overlay-canvas.ts    the overlay canvas, its frame loop and repaint rules, dispose()
      test-support/        graphics-harness.ts: fake terminal and decoder, happy-dom container
    kitty-feature.ts ← installKitty: KittyGraphics on the container, its replies sent
                       through the connection (ADR 060)
  connection/output-pipeline.ts ← the per-message order: replay window, KittyGraphics.feed
                       (which writes to the terminal), ack after the parse, smooth scroll
  app/start-client.ts ← installs the kitty feature at step 3; app/connect-pty.ts builds the
                       pipeline around it and resets it when a socket opens
```

## Known limitations

- **Placements stop following the text once the scrollback is full.** A placement
  is anchored to the number of scrollback lines plus its row when it was made.
  That number stops growing when the scrollback reaches its limit (about 10,000
  lines with the default `scrollbackLines`, ADR 046), while output keeps pushing rows off the top,
  so from then on a main-screen placement stays at its screen row instead of
  scrolling away with its text. The emulator exposes no count of rows it has
  evicted, so the client cannot correct for it. The alternate screen has no
  scrollback and is not affected. Native support in the emulator (which tracks
  positions itself) is the real fix.

- The emulator does not know placed images exist: text written over one does not
  erase it (one shown by Unicode placeholders is erased). Cleared by `CSI 2 J` / `CSI 3 J`, alt-screen switch, and `ESC c`.
- Images do not come back on a reload or reconnect: their data is not stored
  (see Reconnect). A program that redraws shows them again.
- The cursor movement of `a=p` (a placement of an image sent earlier with `a=t`)
  is not stored, so text a program then draws beside it with relative moves can
  be replayed on other rows.
- Device-pixel sizes mean a full-window frame on a 2x display is 4x the pixels.
  Bandwidth and decode cost are unmeasured; a Worker or a lower scale may be
  needed.
- Copying a selection over an image shown by Unicode placeholders copies the
  placeholder characters, and the image covers the selection highlight.
- Windows: ConPTY may filter APC sequences before they reach webtty, in which
  case graphics from Windows-side programs never arrive; not verified here.
  terminal-browser itself is macOS/Linux only.
- The scale a program uses for CSS pixels comes from its own machine's display
  (terminal-browser asks Electron), not from the browser tab. Local use on one
  display is consistent; a remote or mixed-DPI setup can still mismatch.

## Features

| Feature | Description | ADR | Done? |
|---------|-------------|-----|-------|
| APC splitter | Stateful across chunks; strips APC from text handed to the terminal | [ADR 032](../adrs/032.client.kitty-graphics-overlay.md) | ✅ |
| Direct-transmission decode | `t=d`, `f=24/32/100`, `o=z`, chunked | [ADR 032](../adrs/032.client.kitty-graphics-overlay.md) | ✅ |
| Overlay canvas + placements | Anchored to scrollback rows, cleared on screen clear / alt switch | [ADR 032](../adrs/032.client.kitty-graphics-overlay.md) | ✅ |
| Query and size replies | `a=q` from the client; `CSI 14t` / `16t` / `18t` from Ghostty since ADR 047 | [ADR 032](../adrs/032.client.kitty-graphics-overlay.md), [ADR 047](../adrs/047.client.official-engine-only.md) | ✅ |
| terminal-browser (standalone) works | Verified end to end in a browser tab on macOS (HiDPI) | [ADR 032](../adrs/032.client.kitty-graphics-overlay.md) | ✅ |
| Scrollback without image data (server) | Kitty graphics commands stay out of `session.scrollback`; the cursor move of `a=T` stays; a client that joins inside a command drops its rest | [ADR 072](../adrs/072.webtty.scrollback-without-images.md) | ✅ |
| Unicode placeholders | `U=1` virtual placements, shown where the text has U+10EEEE cells; for tmux and terminal-browser embedded mode, neither of which has been tested itself | [ADR 075](../adrs/075.client.kitty-unicode-placeholders.md) | ✅ |
| Feature queries | `a=q,e=<action>`: how programs detect Unicode placeholders | [ADR 075](../adrs/075.client.kitty-unicode-placeholders.md) | ✅ |
