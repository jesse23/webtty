# SPEC: Architecture

**Last Updated:** 2027-01-02

---

## Description

How webtty's code is organised: the layers, the folders, what kind of module each file is, who may import whom, how big a file may grow, how files are named and commented, and how they are tested. The behaviour of each part is in its own SPEC ([webtty](webtty.md), [client](client.md), [cli](cli.md), [config](config.md), [kitty-graphics](kitty-graphics.md), [key-bindings](key-bindings.md)); this SPEC is the map that tells a reader where that behaviour lives in the code.

**Why a SPEC of its own, not a section of `webtty.md`?** `webtty.md` describes the product (sessions, the REST API, flow control). The code organisation is a repo-level concern that every module shares and every change has to follow, so it gets its own living SPEC, as [development.md](../references/development.md) asks for a repo-level concept.

The rules here are decided in [ADR 059](../adrs/059.architecture.code-organisation.md) (organisation and conventions), [ADR 060](../adrs/060.client.feature-modules.md) (the client composition root and feature modules), [ADR 061](../adrs/061.client.vendor-split.md) (splitting the vendored terminal layer), [ADR 080](../adrs/080.architecture.native-program.md) (the native program, server and CLI), [ADR 064](../adrs/064.architecture.test-strategy.md) (testing) and [ADR 065](../adrs/065.client.listener-teardown.md) (the listener teardown fix, the one deliberate behaviour change).

## Principles

1. **One file, one job, one name.** A file holds one class, one service, one group of pure functions on one subject, one constants table or one set of types, and is named after it.
2. **Folders name a domain, not a kind.** `connection/`, `layout/`, `sessions/`, `routes/`, `engine/`, `render/`. There is no `utils/`, `services/` or `models/` folder; a module's kind is in its header comment.
3. **Dependencies point one way** (below). Nothing imports a layer above it, and sibling features never import each other.
4. **The composition root shows the order.** Every place where order is behaviour (listener registration, install order, the per-message pipeline) is written once, as straight-line code with numbered comments, in the root that wires it, `src/client/app/start-client.ts`.
5. **Globals come in through the constructor.** A class or service takes the browser or Node API it touches (`WebSocket`, timers, `requestAnimationFrame`, `document`, `navigator`, the clipboard, `fetch`, `spawn`) as a `deps` or `host` argument with a production default, so a test passes a fake.
6. **Hot paths stay direct calls.** No event bus, emitter fan-out, closure or allocation is added on: the WebSocket `onmessage` pipeline, the render loop, the per-cell decode and paint.
7. **Behaviour is frozen by a refactor.** Wire protocol, config keys, CLI output, HTTP routes and bodies, listener targets, phases and order stay byte-identical. A behaviour change is its own commit with its own ADR.
8. **No framework, no new runtime dependency.** Plain TypeScript classes and functions; one pinned devDependency (`happy-dom`, ADR 064) for DOM tests.

## Layers and dependency rules

```
src/client:
  index.ts (entry)
    └► app/start-client.ts (composition root)
         └► features/*   ──► connection/, layout/, app/ (context, platform, client-config)
                                   ├► terminal/  (the barrel index.ts only)
                                   │        └► terminal/** ──► engine/, lifecycle/
                                   └► engine/blood/  (blood.ts only) ──► engine/
```

| Rule | Checked by |
|---|---|
| `src/client/**` imports no `node:*` module and nothing from outside `src/client`, not even a type: the page is built from that folder alone. | `scripts/check-architecture.ts` |
| The page uses nothing that only Bun or Node has, such as `Buffer` or `process`: the tests run under Bun and would not notice. | `tsconfig.page.json`, which knows a browser with ES2022 only, in `bun run lint`; `tsconfig.json` checks the page, its tests and the scripts with Bun's types |
| `src/client/terminal/**` imports nothing outside itself but `engine/` and `lifecycle/`, and nothing of `engine/blood/`. `engine/blood/**` imports nothing outside itself but `engine/`, which imports neither of the two: the terminal sees its engine only through that interface (ADR 079). `lifecycle/**` imports nothing outside itself. | same |
| The rest of the page, the app code, imports `terminal/` and `engine/` only through `terminal/index.ts` (the barrel) and `engine/blood/blood.ts`, never a deep path. Tests may deep-import. | same |
| `src/client/features/<a>/**` never imports `src/client/features/<b>/**`. Features reach each other only through handles the composition root passes in. | same |
| `src/client/app/**` (except the composition root `app/start-client.ts`), `connection/**` and `layout/**` never import `src/client/features/**`: they sit below the features, so a feature importing them cannot reach another feature through them. | same |
| Inside `terminal/`, the parts import narrow interfaces (`engine/engine-types.ts`, `terminal-context.ts`, `render/renderable.ts`) with `import type`. Only `terminal.ts` and the barrel import a facade (`terminal.ts`, `render/renderer.ts`, `input/input-handler.ts`, `selection/selection-manager.ts`), not even as a type elsewhere, so a part depends on no facade class and no runtime import cycle can form. `Terminal` passes itself to its parts as their `TerminalContext`. | same (any import of a facade from a part, and any runtime cycle), plus review |
| A file under a `test-support/` folder is never named `*.test.ts`, and no file imports a `*.test.ts` file. | same |
| The import rules above apply to source files only, not to tests. | same |
| The checker counts `.ts` files only, excluding `*.d.ts`; fixtures, the wasm, JSON, Markdown, HTML and CSS are not source. | same |

**Contracts between the page and the program.** They share no code, so tests hold them together. `ClientConfig` in `app/client-config.ts` is what the page reads from `/api/config`; `native/webtty/tests/e2e-routes.test.ts` pins the reply, key by key and in order, to a value of that type. The close codes the page acts on (1001, 4001, 4003), the size of a replay's pieces and the longest graphics command are constants of the page, and `native/webtty/tests/page-contract.test.ts` checks them against the running program or its source.

## Folder tree

The tree as it is. Files marked *(entry)* keep their path because `scripts/build.ts`, `package.json` and the tests name them; `dist/` names (`client-browser.js`, `blood-vt.wasm`, `client.css`, `client.html`, `shell-integration/`, `THIRD_PARTY_LICENSES`) never change, as the program is built with them.

```
src/
  client/
    index.ts (entry)            7 lines: await startClient(browserEnv())
    client.html  index.css      (paths fixed: copied by scripts/build.ts)
    app/
      start-client.ts           composition root: bootstrap, install features in the documented order, connect
      connect-pty.ts            wiring: step 7, the PtyConnection's host (created, open, output, close) and its per-socket ack
      browser-env.ts            adapter: ClientEnv, everything start-client touches outside its own objects (see below)
      client-context.ts         types: ClientContext, Feature, Disposable
      client-config.ts          service + types: ClientConfig, Theme, KeyboardBinding, …, loadClientConfig(fetch)
      terminal-config.ts        util (pure): toTerminalOptions(config, theme, engine)
      terminal-theme.ts         util (pure): toTerminalTheme (was theme.ts)
      client-theme.ts           object: ClientTheme, the light or dark theme in use and its changes (ADR 078)
      platform.ts               util: detectMac(navigator), isTerminalFocused(doc, container)
    connection/
      pty-connection.ts         service: PtyConnection (URL, connect, reconnect, send, sendResize, isOpen; WebSocket ctor and timers injected)
      close-codes.ts            constants: the close codes the client acts on
      close-policy.ts           util (pure): closeActionFor(code)
      status-line.ts            util (pure): the "[ webtty ]" ANSI status line
      output-pipeline.ts        util: createOutputHandler(…) – the fixed per-message call order
      output-ack.ts             object: OutputAck (was ack.ts)
      replay-window.ts          object: ReplayWindow (was replay.ts)
      sized-replay.ts           object: SizedReplay (holds the replay, then writes each part at its size)
    layout/
      fitter.ts                 service: Fitter { fit(), schedule(), onFitted } (rAF coalesced)
      conpty-resize.ts          object: ConptyResize, the fitter's terminal behind ConPTY: resizes it where the output shows that ConPTY did (ADR 077)
      repaint-start.ts          util (pure): repaintStart, where ConPTY's repaint starts in the text on the screen (ADR 077)
      fit-grid.ts               util (pure): fitGrid, the grid that fits the container
      fit-insets.ts             util (pure): computeInsets (was fit.ts)
      layout-feature.ts         feature: ResizeObserver, window resize, fonts.ready, DPR watch, padding colour (theme or program)
      repaint-on-visible.ts     feature: the Chromium canvas repaint on visibility (ADR 031)
      terminal-canvas.ts        constants + util: the canvas selectors (today's exact strings) and terminalCanvas()
      edge-rects.ts             util (pure): computeEdgeRects
      edge-extender.ts          view: EdgeExtender (+ dispose)
    features/
      tab-title/                tab-title.ts (object), tab-title-feature.ts
      notifications/            desktop-notifier.ts (object), browser-notifications.ts (adapter + activates), notifications-feature.ts
      clipboard/                clipboard-writer.ts (object, was clipboard-write.ts), clipboard-feature.ts
      paste/                    non-text-paste.ts (util), paste-service.ts (service), paste-feature.ts
      find/                     find-bar.ts (view), find-format.ts (util), find-keys.ts (util; takes the shortcut lookup, never imports keyboard/), find-feature.ts
      keyboard/                 key-bindings.ts, shortcut-map.ts (was shortcuts.ts), shortcut-commands.ts, screen-clear.ts (Cmd+K), font-zoom.ts, key-dispatcher.ts (feature), font-zoom-feature.ts
      compose/                  composer.ts (view + dispose), composer-geometry.ts (util)
      scroll/                   smooth-scroll.ts, scroll-split.ts, wheel-classifier.ts (VS Code MIT notice), wheel-stream.ts, scroll-feature.ts
      kitty/
        protocol/               apc-splitter.ts, apc-command.ts, chunk-assembler.ts, kitty-reply.ts, png-size.ts, cell-geometry.ts, control-scanner.ts,
                                feature-query.ts, placeholder-runs.ts, rowcolumn-diacritics.ts
        graphics/               image-store.ts, image-decoder.ts, placements.ts, virtual-placements.ts, placement-tables.ts,
                                placement-geometry.ts, placeholder-geometry.ts, kitty-limits.ts,
                                kitty-error.ts, kitty-terminal.ts, overlay-canvas.ts (+ dispose), kitty-graphics.ts (facade),
                                test-support/graphics-harness.ts
        kitty-feature.ts
    terminal/                   the terminal: screen, keys, mouse, selection, search; see "The terminal and its engine"
    engine/                     what the terminal and its engine share, and blood/, the TypeScript of the engine
    lifecycle/                  clock.ts (time, timers and frames), disposable-store.ts, event-emitter.ts; used by all of the page
    vendor/
      blood-vt/                 no TypeScript: blood-vt.wasm and its sidecar, the wrapper/ it is built with, Blood's licences, PROVENANCE.md (ADR 079)
    test-support/               the page's fakes and harnesses; no *.test.ts
                                of the app: fake-terminal.ts, fake-socket.ts, fake-window.ts, fake-resize-observer.ts, fake-context.ts,
                                fake-client-env.ts, manual-clock.ts, recording-target.ts, dom-window.ts, layout-box.ts;
                                of the engine: wasm.ts (the one WASM path, a cached loadEngine()), ghostty.ts (the engine of webtty 2, ADR 081),
                                engine-pair.ts (both), terminal-text.ts (row text, cell colours),
                                hostile-output.ts (sequences that ask for an answer), random-output.ts (output and resizes by seed);
                                of the terminal: fake-canvas.ts, fake-event-target.ts, selection-fixture.ts (a SelectionManager on a recording canvas and document),
                                raster-canvas.ts and renderer-harness.ts (renderers on canvases that record or rasterise),
                                recording-context.ts (a 2D context that logs the painters' calls, shared by the painter tests),
                                terminal-harness.ts (a whole Terminal made on the fakes, driven through its public API),
                                fake-terminal-context.ts (what a part sees of the Terminal, as a fake), plain-options.ts (every option, with a plain value)
      fixtures/                 PTY captures
    test-support.test.ts        the fakes' self-tests
scripts/
  build.ts                      entry: dist/, the page that is built into the program
  build-native.ts               entry: the program, from dist/ and native/webtty/ (ADR 080)
  check-architecture.ts         entry: walks src/ and scripts/, runs the rules below, applies the allowlist (+ test)
  architecture/                 the checker's parts, each with its test: source-file.ts (paths, layers), size-limits.ts,
                                import-scan.ts, import-rules.ts (one table entry per rule), import-cycles.ts,
                                naming-rules.ts, ratchet.ts, ratchet-allowlist.ts (the data, with each entry's step)
  check-coverage.ts             entry: the coverage targets and the pure-module list over bun's lcov report
                                (run by test:coverage) (+ test)
  npm-packages/                 the npm packages of version 3 (ADR 082): packages.ts names and package.json, folders.ts, launcher.sh, pack.ts (entry); checksums.ts; registry.ts, sandbox.ts, try-install.ts (entry) the install tests
  release/                      the release (ADR 083): plan.ts, publish.ts, available.ts, tag.ts, placeholders.ts (entries); version.ts (pure), git.ts, npm-state.ts, packed.ts;
                                rehearsal/ runs release.yml here: workflow.ts, place.ts, npm.ts (a registry), gh.ts (stands in for gh)
  check-pkg-manager.ts          the package-manager guard
  scroll-bench/                 the scroll benchmark (SPEC scroll-benchmark, ADR 068): bench.ts entry (bench:scroll);
                                bench-args.ts, cdp.ts (a running Chrome's DevTools), screencast.ts, inputs.ts (trackpad,
                                wheel, TrackPoint), scenarios.ts, measure.ts, page.ts, metrics.ts (pure), summary.ts,
                                session-api.ts, dump.ts; stream.sh and scenarios.example.json; pure parts tested
  get-native.ts                 CLI only: gets the native program that CI built (ADR 080)
  build-blood-vt.ts             CLI only: builds vendor/blood-vt from a Blood checkout, or --verify (ADR 079)
  blood-vt/                     pin.ts (sidecar, hashes)
  vt-compare/                   Blood and the Ghostty of webtty 2 after the same bytes: ab.ts entry (test:ab), known.ts (the accepted differences),
                                known-prints.json (a hash of each);
                                parts.ts, report.ts, state.ts, differences.ts, engines.ts; cases.ts, case-text.ts,
                                mouse-cases.ts, row-cases.ts,
                                scenarios.ts, hostile.ts, random.ts; browser.ts, browser-steps.ts; chrome.ts,
                                page-run.ts, page-input.ts, page-differences.ts, fake-shell.ts, fake-shell-program.ts (any
                                page in Chrome); speed.ts, speed-run.ts, inputs.ts (ADR 079, ADR 081)
  page-compare/                 the page beside the page of an earlier commit (ADR 084): compare.ts entry (test:page), base-page.ts (builds it),
                                page-pair.ts, more-steps.ts, intended.ts and intended.json (the differences on purpose)
```

### The terminal and its engine

`src/client/terminal/` is the general terminal code. It was copied from coder/ghostty-web and has changed much since; its `LICENSE` and `PROVENANCE.md` are beside it. Four of its files are **facades**, each a public class over its parts (ADR 061). The files of one subject are in one folder, tests included; what belongs to the terminal as a whole is at the top:

```
terminal/
  index.ts              public barrel: the only path app code imports (adds Glide, Pace, watchDevicePixelRatio, DisposableStore, listen)
  terminal.ts           facade: Terminal (its API and events; makes its parts)              (≤ 600)
  terminal-options.ts   the options a page gives
  terminal-context.ts   what the parts see of the Terminal; they import this, never terminal.ts
  option-mapping.ts  dom-setup.ts  pointer-cell.ts  cell-range.ts
  viewport.ts  focus-tracker.ts  find-controller.ts  write-pipeline.ts  render-loop.ts  scrollbar-controller.ts
  sync-hold.ts (painting held during an app's synchronized update)  sync-scan.ts  glide.ts
  render/               renderer.ts   facade: CanvasRenderer                                (≤ 400 until it is split)
                        renderable.ts  default-theme.ts  device-pixel-ratio.ts  row-band.ts  font-metrics.ts  cell-painter.ts  cell-shapes.ts
                        row-repainter.ts  cursor-painter.ts  scrollbar-geometry.ts  scrollbar-painter.ts  decoration-tracker.ts  viewport-clip.ts
                        search-highlights.ts  app-colors.ts (the default colours a program changed, ADR 073)
  input/                input-handler.ts   facade: InputHandler
                        key-encoding.ts  text-input.ts (SentText)  mouse-report.ts  right-click.ts  wheel-controller.ts  wheel-ticks.ts  tick-pacer.ts
  selection/            selection-manager.ts   facade: SelectionManager state + API
                        selection-coords.ts  auto-scroll.ts  context-menu-textarea.ts  clipboard-copy.ts
  links/                find-link.ts  link-hover.ts
```

The engine is beside it, so that either side can change without the other (ADR 079):

```
engine/                 no wasm call, no DOM, nothing of the engine or the terminal
  engine-types.ts       the interface: TerminalEngine, EngineTerminal and what they take and return
  cell-types.ts  key-types.ts
  blood/                the TypeScript of Blood; its wasm is in vendor/blood-vt/
    blood.ts            facade: Blood factory class, the TerminalEngine
    blood-terminal.ts (facade)  blood-context.ts (wasm calls)  blood-screen.ts  blood-marks.ts  blood-selection.ts  blood-search.ts
    blood-mouse.ts  blood-effects.ts  blood-clipboard.ts  blood-clipboard-write.ts  blood-base64.ts  blood-key-codes.ts  blood-key-encoder.ts
    row-ref.ts (a decoded row)  engine-defaults.ts  read-wasm.ts  text-mime.ts  key-protocol-reply.ts
```

## Module kinds and patterns

Every file is one of these kinds, named in its header comment.

| Kind | What it is | Pattern | Example |
|---|---|---|---|
| **entry** | Process or bundle entry; no logic | calls the composition root | `src/client/index.ts` |
| **composition root** | Builds the objects, wires them in the documented order, returns one disposer | explicit construction, no container | `app/start-client.ts` |
| **feature** | Wires DOM and terminal events to objects; holds no logic beyond the wiring | `install<Name>(ctx, deps): <Name>Feature`, where `<Name>Feature extends Disposable` and adds the small API others need | `tab-title-feature.ts` |
| **service** | A class doing I/O through injected collaborators | constructor injection with production defaults | `PtyConnection`, `PasteService` |
| **object** | Pure state machine or value object | class, no I/O | `ReplayWindow`, `OutputAck`, `Glide` |
| **view** | A DOM widget; takes its `document` | builds its DOM in the constructor, `dispose()` removes it | `FindBar`, `Composer`, `EdgeExtender` |
| **util** | Pure functions on one subject | functions only | `close-policy.ts`, `fit-insets.ts` |
| **adapter** | Wraps one browser or Node API behind a narrow interface | function returning the interface | `browser-notifications.ts`, `browser-env.ts` |
| **constants** | Named values with their ADR | `const` exports | `close-codes.ts`, `engine-defaults.ts` |
| **types** | Interfaces and type aliases only | `export type` / `interface` | `client-context.ts`, `engine-types.ts` |
| **facade** | A public class that composes collaborators and keeps a stable API | delegation; collaborators created in one place | `Terminal`, `BloodTerminal`, `CanvasRenderer` |

Other patterns used, each in one named place: **Command map** for shortcut dispatch (`shortcut-commands.ts`), **Disposable store** for listener and timer teardown (`lifecycle/disposable-store.ts`).

### Disposables

`listen(target, type, fn, options)` adds a listener and returns a `Disposable` that removes it with the same `capture` flag. `toDisposable(fn)` wraps a timer or frame cancel. `DisposableStore` collects disposables and disposes them once, in reverse order; disposing twice is a no-op, and a disposable added after `dispose()` is disposed at once. Every class that adds a listener, a timer, an interval or a `requestAnimationFrame` loop owns a store and releases it in `dispose()`.

### The client composition root

`startClient(env)` runs these steps, in this order, written once in the file with numbered comments. The order is today's `index.ts` (at commit d333069) with three moves, each stated with why it is equivalent; it is pinned by a test that installs everything on fakes and records each listener's target, type, phase and position and each terminal emitter subscription.

1. **Bootstrap.** The session id from `location`; the config (`/api/config`); `ReplayWindow`; the `TabTitle` object (it sets `document.title`, so it stays before the wasm load); `Blood.load('/dist/blood-vt.wasm')`; the terminal theme; the padding colour; `new Terminal(container, toTerminalOptions(…))`.
2. **Layout and views.** `EdgeExtender`; `Composer` (container `compositionstart`, `compositionupdate`, `compositionend`, `focusout`); `WheelStream` and `SmoothScroll`; the `Fitter`, whose first `schedule()` runs here; the `ResizeObserver`; window `resize`; `fonts.ready`; the DPR watch (all in `installLayout`); repaint on visible (document `visibilitychange`). *The DPR watch moved up* past repaint on visible so the layout feature owns it. Equivalent: it listens on a `matchMedia` query, not on the document, so no listener on a shared target changes position.
3. **Kitty graphics.** `KittyGraphics` (its overlay into the container, a document `visibilitychange`); its replies go out through the connection handle, which is created at step 7 and read only when a reply is sent.
4. **Clipboard.** `onClipboardWrite`; window capture `keydown`, `mousedown`, `paste`, `drop` arming the writer.
5. **Tab title.** `onTitleChange`, `onBell`; container `focusin`; window capture `keydown`.
6. **Notifications.** `DesktopNotifier`; `onDesktopNotification`; window capture `keydown` and `mousedown` (user input); container `focusin`; document `visibilitychange`; window capture `keydown` (attended).
7. **The connection.** `layout.fit()`, so the first size sent is the right one, then `connect()`: when the socket is created, `clipboard.connected()`, `replay.connected()` and `sizes.connected()` run synchronously; on open, `graphics.reset()`, the resize message, `resyncFocus()`. It stays at today's position (it was never last).
8. **Scroll hooks.** `attachCustomWheelEventHandler`, `attachWheelPace`, `attachBeforeRender`.
9. **The find bar** and its `onFindChange` subscription. *Moved up* from after the shortcut listener so the dispatcher gets a handle instead of a forward reference. Equivalent: the bar appends its root to `document.body` (the only append to the body) and listens only on its own elements, and it is the only `onFindChange` subscriber.
10. **The key dispatcher:** **one** container capture `keydown` listener, at the binding listener's position. A configured binding wins (`preventDefault`, `stopPropagation`, scroll to the bottom, send its chars, return); otherwise Ghostty's shortcuts run with today's `stopImmediatePropagation` and `performable` rules. *The shortcut listener's position merges into it*: the listeners registered between the two were a window listener and emitter subscriptions, none on the container. Being a capture listener it runs after `Terminal`'s own container capture `keydown` (the context-menu key, added in `open()`) and before the InputHandler's bubble listener.
11. **Font zoom:** window capture `keydown` (a window listener so it works without focus), calling `fit()` synchronously.
12. **Input and size:** `term.onData` → `connection.send`, `term.onResize` → `connection.sendResize`. Behind ConPTY the `Fitter` resizes through `ConptyResize`, made before step 2, which sends the size itself, before the terminal has it (ADR 077).
13. **Paste:** `onPasteRequest`, then the container capture `paste` listener.

Everything between these steps runs synchronously after the awaits of step 1, so no event can be dispatched part-way; the order matters only among listeners on the same target and phase and among subscribers of the same emitter, and those orders are the ones above:

| Target, phase | Listeners in order (app only; the terminal's own come first, from `new Terminal`) |
|---|---|
| window capture `keydown` | clipboard arming → tab title attended → notifier user input → notifier attended → font zoom |
| window capture `mousedown` | clipboard arming → notifier user input |
| container `focusin` | tab title attended → notifier attended |
| container capture `keydown` | key dispatcher |
| document `visibilitychange` | repaint on visible → kitty overlay → title and notifier attended |

`ClientEnv` (`app/browser-env.ts`) carries every global the root touches, each with the browser's own as the production value, so the root runs on fakes: `window` (`location`, `devicePixelRatio`, `matchMedia`, `close`, `focus`, and its `addEventListener`/`removeEventListener` for the window listeners), `document` (including `fonts.ready`), `navigator`, `fetch`, `WebSocket`, `ResizeObserver`, `Notification`, `performance.now`, `setTimeout`/`clearTimeout`, `requestAnimationFrame`/`cancelAnimationFrame`, and two factories, `loadEngine(url)` (`Blood.load`) and `createTerminal(options)` (`new Terminal`).

Features get what they need from `ClientContext` (`term`, `container`, `config`, `theme`, `mac`, `doc`, `win`) and from handles the root passes explicitly (the connection, the fitter, the find bar, `clearScreen`). There is no service locator and no event bus.

**The per-message pipeline** is a direct call sequence, with no allocation: `replay.output(len, now)` → `sizes.write(data, feed)` (which calls `graphics.feed(data)`, which writes to the terminal) → `replay.parsed(now)` → `ack.parsed(len)` (after the parse, ADR 048) → `smoothScroll.onOutput()`. A message `sizes.holds()` keeps for the replay is only acknowledged (ADR 077).

### The native program

`native/webtty/` is the server and the CLI, one Blood program ([ADR 080](../adrs/080.architecture.native-program.md)). `bun run build:native` builds it from a built `dist/`; `BLOOD` names the compiler. With `--target darwin-arm64`, `darwin-x64`, `linux-arm64` or `linux-x64` it builds the program as it is released: for any processor of that kind, and on Linux static, with musl.

```
native/webtty/
  main.blood                    entry: `serve` is the server, the rest the CLI
  cli.blood  key.blood          the commands; `webtty key`
  client.blood                  the CLI's HTTP and WebSocket client
  server.blood                  the event loop: connections, frames, timeouts
  routes.blood  commands.blood  the HTTP routes; `/s/:id/execute`
  messages.blood                what a tab sends: its size, acknowledgements, input
  sessions.blood  shells.blood  sessions, pacing and replay; PTYs, from start to end
  text.blood  images.blood      queries and input modes in the output; kitty graphics kept out of the scrollback
  policy.blood  origins.blood   the Host and Origin rules, IDs and paths
  config.blood  json.blood      the config file; JSON as JavaScript reads and writes it
  native.blood  process.c  assets.c   what Blood cannot do: child processes, SIGCHLD, built-in files
  LICENSES.txt                  the licences of Blood and of the library code in the program
  shell-integration/            the scripts the shells read, built in and copied to dist/shell-integration/: zsh/.zshenv, bash/webtty.bash
  *_tests.blood                 the rules of each, case by case
  tests/                        http, request-policy, sockets, tabs, robust, cli: the program beside webtty 2 (servers.ts,
                                terminals.ts); page-contract: read by the page's code; e2e-*: one server or CLI by itself;
                                page-folder; shell-scripts: the scripts in real shells (shell-session.ts)
```

The rules that need no connection (queries, modes, images in the scrollback, trimming, pacing, hosts and origins, the config) are tested in Blood, in `*_tests.blood` beside what they test; `blood test` runs them, in CI before each build is used. What the page and the program have to agree on is in `tests/page-contract.test.ts`, which reads the program's output with the page's own code.

The reference is the published `webtty@2.3.2`, the dev dependency `webtty-2` that the engine is compared with too ([ADR 081](../adrs/081.client.blood-only-engine.md)). `bun test` compares the program with it if it is built. Without the program these tests are skipped; with `WEBTTY_NATIVE=<program>` they run that one, and fail if it is not there. They use no `ws` or node-pty of their own: both are there for webtty 2 only. CI builds the four programs and runs all of `native/webtty/tests/` with each; on Alpine, which webtty 2's node-pty does not run on, only the tests without webtty 2.

The page is built into the program. With `WEBTTY_DIST=<folder>` it serves the page from there instead, read anew for each request, so that work on the page needs no new build of it: `bun run server:native`, and the browser part of `test:ab`. `bun run get:native` gets a program from CI, without the Blood compiler. The TypeScript import and size rules do not cover `native/`.

## Size limits

Counted in lines of `.ts` source (not `*.d.ts`), comments and blank lines included. Checked by `scripts/check-architecture.ts` under `bun test`. During the refactor it ran on both branches: the checker landed first on the client branch and the server branch started from that commit, so every server step ran it too.

| Files | Aim | Hard limit |
|---|---|---|
| Source, of the page and of scripts | ≤ 200 | 300 |
| `terminal/terminal.ts` (one method for each thing the page asks of the terminal) | | 600 |
| `engine/engine-types.ts` (the interface of an engine, types only) | | 400 |
| `terminal/render/renderer.ts`, and `cell-painter.ts` beside it and `engine/blood/blood-terminal.ts`, until they are split | | 400, and 310 |
| Test files | ≤ 600 | 800 |
| Functions | ≤ 60 lines | not checked; hot paths (`decodeRow`, `render`) say why when longer |

The checker carries a **ratchet allowlist** (`scripts/architecture/ratchet-allowlist.ts`): a file over its limit, with its line count, or a rule break, keyed `<rule> <file> -> <target>` or `<rule> <file>`, each with the step that removes it. A listed file may shrink or disappear, never grow. During the refactor it held what the tree broke when the checker landed, and each step removed the entries it fixed; while the client and server branches ran apart, a missing entry was tolerated so the server branch never edited the checker. Since the merge the list is **empty and strict**: the whole tree passes with no exception, a stale entry fails, and a new entry is a reviewed exception with the step that removes it.

## Naming

- **Files** are kebab-case and named after their main export: `class OutputAck` → `output-ack.ts`, `findBinding` → `key-bindings.ts`. Classes and services are nouns (`PtyConnection`); pure helper files are named for their subject (`close-policy.ts`, `fit-insets.ts`).
- **Feature installers** are `<name>-feature.ts` exporting `install<Name>`.
- **Narrow collaborator interfaces** are `<Thing>Host` (what an object needs from its owner) or `<Thing>Source` (what it reads).
- **Constants** sit at the top of the one module that uses them; a `*-constants.ts` file exists only when several modules share them.
- **Banned:** `utils.ts`, `helpers.ts`, `misc.ts`, `common/`, and a bare `types.ts` at a folder root (type files are named for their domain: `key-types.ts`, `cell-types.ts`). `index.ts` is only the entry or the terminal's barrel.
- **Basenames are unique** within `src/client`, so editor tabs and stack traces read without the path.

## Comments

- **File header:** one to three plain sentences: what the module is, its kind, and the ADRs behind it. Example: `// Sends ack messages as output is parsed, so the server paces a slow tab (object, ADR 048).`
- **Files derived from Coder's code** start with: `// Derived from coder/ghostty-web lib/<original>.ts (MIT, see LICENSE and PROVENANCE.md in terminal/).` **The others in `terminal/`, `engine/` and `lifecycle/`** start with `// webtty (ADR NNN), not from upstream.`
- **`(webtty, ADR NNN)` tags** move with the lines they describe.
- **Every export** has a JSDoc line saying what it is for, not restating its signature.
- **Inline comments** say why, in the repo's plain style with ADR references. No section banners (`// ---- Private ----`), no comments restating the code. Stale upstream text is fixed as files are touched (`@cmux/ghostty-terminal`, `Phase 2`, `Ghostty.load()` without a path).

## Testing

- **Placement.** A test sits next to its module as `x.test.ts`. A test of a folder as a whole sits in that folder: `terminal/barrel.test.ts` (the public surface) and `terminal/provenance.test.ts` (every file's origin header and the PROVENANCE.md lists), and in `engine/` the tests of what an engine does, whichever it is. Shared fakes live in `test-support/` folders.
- **Pure modules:** table-driven tests, 100% lines.
- **Objects and services:** tested through their public API with fakes from `test-support/` (`FakeSocket`, `ManualClock` for timers and rAF, `FakeTerminal`, `RecordingTarget` for listeners).
- **Views and features:** `happy-dom` (pinned devDependency), used as an explicit `new Window()` whose `document` is injected; never registered globally, so tests that stub globals are not disturbed (ADR 064).
- **Between the parts of the terminal:** what `Terminal` passes from one part to another has its tests in `terminal/terminal-wiring.test.ts`, through a whole terminal on the real engine. The parts' own tests stay green when such a wire is cut.
- **In the browser:** CI runs the same steps on the page of a change and on the page before it, in Chrome, and every difference has to be one that the change names ([ADR 084](../adrs/084.architecture.page-comparison.md)). Here: `bun run test:page --base origin/next`. A feature that shows or sends something new gets its steps in `scripts/page-compare/more-steps.ts`.
- **Teardown:** every `dispose()` has a test that it removes each listener, timer and frame it added, and that a second `dispose()` does nothing.
- **Order:** the client root has an install-order test; the per-message pipeline and the on-open sequence have call-order tests; the key dispatcher has a case-by-case equivalence test against the old two-listener behaviour.
- **Server and CLI:** the rules in Blood, the rest against the running program, in `native/webtty/tests/` (see [The native program](#the-native-program)). Each test starts it on a free port with a temporary `HOME`; none may fall back to the configured port.
- **The engine:** one cached `loadEngine()` (`test-support/wasm.ts`) so new test files do not each compile the wasm. Tests that hold the engine to Ghostty's answers ask `askBoth()` (`test-support/engine-pair.ts`, ADR 081). New tests do not reach private members through `as unknown as {…}` casts; they test the collaborator that now owns the state.
- **Listener snapshots.** `terminal/listener-snapshot.test.ts` makes a `Terminal` on recording targets and snapshots every listener it adds (target, type, capture, order) and which of them `dispose()` removes: all of them (ADR 065). A change that only moves code leaves the snapshot as it is. `terminal/dispose.test.ts` checks that `dispose()` also clears every timeout, interval and animation frame, including after a constructor that failed.
- **Coverage targets** (`bun run test:coverage`): ≥ 95% of the page's lines and ≥ 90% of its functions; the pure modules listed in `PURE_MODULES` at 100% lines, each loaded by a test. Bun's `coverageThreshold` counts test support too, so `bunfig.toml` sets a floor (85% lines, 80% functions) and `scripts/check-coverage.ts`, run by `test:coverage` after `bun test --coverage --coverage-reporter=lcov --coverage-reporter=text`, enforces the targets from `coverage/lcov.info`. Test code (`*.test.ts`, `test-support/`) and `scripts/` are not counted. Bun writes an lcov record only for a file some test loads, so the check also fails on any `src/` source file with no record, except the type-only modules and the thin entry listed in `NOT_LOADED`. A new pure module joins the list with its table-driven test.

## Features

| Feature | Description | ADR | Done? |
|---|---|---|---|
| Architecture SPEC and conventions | Layers, folders, module kinds, naming, size limits, comments | [ADR 059](../adrs/059.architecture.code-organisation.md) | ✅ |
| Architecture checker | `scripts/check-architecture.ts`: size limits with a ratchet (empty and strict since the merge), import rules, cycles, naming | [ADR 059](../adrs/059.architecture.code-organisation.md) | ✅ |
| Client composition root and feature modules | `start-client.ts`, `install(ctx, deps)`, PtyConnection, one key dispatcher, `index.ts` an entry only | [ADR 060](../adrs/060.client.feature-modules.md) | ✅ |
| Kitty graphics split | `kitty.ts` and `graphics.ts` split into `features/kitty/protocol` and `graphics` | [ADR 060](../adrs/060.client.feature-modules.md) | ✅ |
| Terminal, renderer, input and selection split | four facades over their parts, in folders by subject; every file with its origin header | [ADR 061](../adrs/061.client.vendor-split.md) | ✅ |
| Listener teardown | `Terminal.dispose` and `SelectionManager` release every listener | [ADR 065](../adrs/065.client.listener-teardown.md) | ✅ |
| Test strategy | test-support fakes, injected happy-dom, tests beside their files, listener snapshots, coverage check (`scripts/check-coverage.ts`) | [ADR 064](../adrs/064.architecture.test-strategy.md) | ✅ |
| Engine behind an interface | `TerminalEngine` in `engine/`, `engine/blood/` and `terminal/` on either side of it | [ADR 079](../adrs/079.client.blood-vt-engine.md) | ✅ |
| One engine, neutral names | Ghostty's wasm, binding and updater removed, the terminal's code in `terminal/`, webtty 2 as the tests' measure | [ADR 081](../adrs/081.client.blood-only-engine.md) | ✅ |
| Native program | `native/webtty/`: server and CLI as one Blood program, with tests that compare it with webtty 2; the TypeScript ones are removed | [ADR 080](../adrs/080.architecture.native-program.md) | ✅ |
| Page comparison | `scripts/page-compare/`: the page of a change beside the page before it, in Chrome, in every pull request | [ADR 084](../adrs/084.architecture.page-comparison.md) | ✅ |
