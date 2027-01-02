# What changes with version 3

webtty 3 has a new engine: the part that reads what programs print and keeps the screen, the scrollback and the cursor. Version 2 used [Ghostty](https://ghostty.org)'s; version 3 uses the terminal package of [Blood](https://blood-lang.org). What you see around it, the drawing, keys, selection, search, colours, links and images, is the same code as before. There is nothing to set, and your config keeps working.

The two engines were compared with the same output: over a thousand written cases and tens of thousands of random ones, and a page in Chrome. This page lists what you may notice.

## What stays, and what is gone

- **The same:** your config file with all settings, the port, the commands and the URLs. `webtty --licenses` is new.
- **New:** the server and the command line are one native program, written in Blood like the engine, and no longer need Node or Bun to run. The engine runs in the page, as WebAssembly.
- **Gone:** Windows and macOS before 15, [with version 2 only](#windows-and-older-macos) for now.

Version 3 is tested on macOS 15 on Apple silicon and Intel, on Ubuntu 24.04 on arm64 and x64, and on Alpine on x64, with the page in Chrome.

## Update

Stop the old server first. This ends all sessions.

```sh
webtty stop
npm install -g webtty@3    # or: bun add -g webtty@3
webtty
```

If you forget the stop, `webtty` opens no page and says:

```
webtty: the running server has lost its page, probably because webtty was updated to 3.0.0.
To change to this version: `webtty stop`, then `webtty start`. The stop closes all open sessions.
```

Do that, and reload tabs that were open.

Without an install, run `npx webtty stop`, then `npx webtty@3`; or `bunx webtty stop`, then `bunx webtty@3`. Plain `bunx webtty` can go on starting version 2 for a while, as Bun keeps it in its cache. Plain `npx webtty` starts the installed version, if there is one.

## Go back

Your config works in both.

```sh
webtty stop
npm install -g webtty@2    # or: bun add -g webtty@2
webtty
```

## Windows and older macOS

Stay on version 2. It needs [Node](https://nodejs.org):

```sh
npm install -g webtty@2    # or, without an install: npx webtty@2
```

On Windows, `npm install -g webtty` and `npx webtty` end with the error `EBADPLATFORM`, "Unsupported platform", and Bun skips the package as an "unsupported platform". An installed version 2 stays as it is.

On an older macOS the install works, but `webtty` then says "version 3 needs macOS 15 or later". The command above brings version 2 back.

## You may notice

| When | Version 2 | Version 3 |
|---|---|---|
| You read Hindi, Bengali or another script of South or Southeast Asia | A group of joined consonants such as `क्ष` or `ক্ষ` takes two cells, also with a vowel sign | It can take one cell more or less: `क्षि` takes three, with a gap after it, and `ক্ষ` one, close to what follows. In `vim`, which counts `क्षि` as three too, the cursor and the text fit together now |
| A vowel sign such as the one in `की` falls on the end of a line | The whole letter goes to the next line | The letter stays, and its sign starts the next line. What you copy is whole |
| You made the window less high after you had used `vim` or `less` and then cleared the screen | The text could be scrolled out of view, sometimes all of it | The text stays where it is |
| You made the window wider after clearing the screen in the middle of a long line | What is left of that line is on the screen | Its first part is one row further up, in the scrollback. Nothing is lost |
| You made the window narrower while a program had put the cursor far to the right | The next line of output could be joined to the line above | It stays a line of its own |
| You paste text with Windows line ends into a program that takes a paste as typed keys | Each line end counts as two Enters, with an empty line between | One Enter |
| You start webtty with `bunx` | The welcome box of a new session says `bunx webtty help` | It says `npx webtty help`. Both work |
| You scroll back a long way | The scrollback could hold fewer lines than `scrollbackLines`, for example 9,700 of 10,000 | It holds all of them, and up to 128 more |

## Only programs notice

- A program that sets its own tab stops keeps them when the window gets a new width, and the normal and the full-screen view each have their own. In version 2 a new width set them back.
- If a program turns on several ways to report the mouse, the widest one counts. In version 2 it was the last one.
- To the question for the terminal's name (`CSI > q`) the answer is another one. A few rare questions have no answer any more, and a few that had none have one.

The whole list, with the sequences, is in [`scripts/vt-compare/known.ts`](../scripts/vt-compare/known.ts). Whatever is not on it is the same in both versions, as far as the comparison reaches.

## In the address of the page

`?vt=` is not read any more. An address with `?vt=blood` or `?vt=ghostty` still opens the page.
