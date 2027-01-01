# What changes in the terminal with version 3

webtty 3 has a new engine: the part that reads what programs print and keeps the screen, the scrollback and the cursor. Version 2 used [Ghostty](https://ghostty.org)'s; version 3 uses the terminal package of [Blood](https://blood-lang.org). What you see around it, the drawing, keys, selection, search, colours, links and images, is the same code as before. There is nothing to set, and your config keeps working.

The two engines were compared with the same output: over a thousand written cases and tens of thousands of random ones, and a page in Chrome. This page lists what you may notice.

## You may notice

| When | Version 2 | Version 3 |
|---|---|---|
| You read Hindi, Tamil, Bengali or another Indic script | Letters and their vowel signs are joined | **Worse:** many vowel signs stand apart from their letter, some on a dotted circle, and some words take more room |
| You made the window less high after you had used `vim` or `less` and then cleared the screen | The text could be scrolled out of view, sometimes all of it | The text stays where it is |
| You made the window wider after clearing the screen in the middle of a long line | What is left of that line is on the screen | Its first part is one row further up, in the scrollback. Nothing is lost |
| You made the window narrower while a program had put the cursor far to the right | The next line of output could be joined to the line above | It stays a line of its own |
| You paste text with Windows line ends into a program that takes a paste as typed keys | Each line end counts as two Enters, with an empty line between | One Enter |
| You scroll back a long way | The scrollback could hold fewer lines than `scrollbackLines`, for example 9,700 of 10,000 | It holds all of them, and up to 128 more |

## Only programs notice

- A program that sets its own tab stops keeps them when the window gets a new width, and the normal and the full-screen view each have their own. In version 2 a new width set them back.
- If a program turns on several ways to report the mouse, the widest one counts. In version 2 it was the last one.
- To the question for the terminal's name (`CSI > q`) the answer is another one. A few rare questions have no answer any more, and a few that had none have one.
- Colours can be set by number, such as `#ff8000` or `rgb:ff/80/00`, no longer by a name such as `red`, in the sequences that change the terminal's colours. The usual coloured output is not meant here.

The whole list, with the sequences, is in [`scripts/vt-compare/known.ts`](../scripts/vt-compare/known.ts). Whatever is not on it is the same in both versions, as far as the comparison reaches.

## In the address of the page

`?vt=` is not read any more. An address with `?vt=blood` or `?vt=ghostty` still opens the page.
