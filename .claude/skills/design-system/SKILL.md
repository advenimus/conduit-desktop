---
name: design-system
description: Build or change anything a person sees in the desktop app with Conduit's design system (design-system/): which part to take, how to extend one, how to make a new one, the rules, the commands and the taste. Use before writing or editing any screen, dialog, menu, row, button, icon or style in src/ or design-system/, when making a mockup of the app, or when design:check fails.
---

# /design-system: build screens from parts

Every button, row, card, color and icon of the app lives in `design-system/`. Screens choose parts and
write words. They do not draw their own. `design-system/README.md` holds the tables that say which name
is for what. Read it before the first edit; this page says how to work.

## Which part to take

Go down this list and stop at the first one that fits.

1. **Take a part that exists.** `design-system/index.ts` lists them all, and `components/<Name>/<Name>.md`
   says when to use one and what to use instead. `npm run design` shows every part in every state, with
   search. Look at how other screens use it too: `grep -rn "<ListRow" src/components`.
   Look also for the same thing drawn by hand, in screens and inside other parts, by its role or its color
   name: `grep -rnE 'role="progressbar"|bg-progress' src design-system/components`. If you end up making a
   part for it, all of these take the new part in the same change.
2. **Extend a part.** When a part is right but for one state or size, give it a prop for that, so every
   screen gets it. Add the state to its show page, its notes and its test in the same change. Do not
   pass classes from the screen to get there.
3. **See whether Kumo has it.** The look starts from Kumo, Cloudflare's open source design system (MIT).
   `design-system/NOTICE.md` names the commit it came from. Read the part there, take what makes it good
   (proportions, keyboard handling, how states differ), and write it in our names:

   ```bash
   KUMO=$(mktemp -d)
   git clone --depth 1 --filter=blob:none --sparse https://github.com/cloudflare/kumo "$KUMO"
   git -C "$KUMO" sparse-checkout set packages/kumo/src
   ls "$KUMO/packages/kumo/src/components" "$KUMO/packages/kumo/src/blocks"
   ```

   Their names differ from ours (their `meter` is a progress bar), so read the whole list. Delete the clone
   afterwards. Copy no class that starts with `kumo-`, no logo and no orange. If you took
   code or a look from it, say what in `NOTICE.md`.
4. **Design a new part.** Only when the first three gave nothing. If only one screen would ever use it,
   make it from existing parts in the screen's own folder instead.

## Making a new part

1. `npm run design:new SessionPicker` makes a working part with its page, its notes and a test, and exports
   it. `npm run design:new SessionPicker -- --group Status` puts it in another group of the catalogue than
   Content: Actions, Fields, Choices, Navigation, Lists, Overlays, Status or Patterns. What it makes is a
   small sheet with words. Replace all four files, and remove the props you do not need.
2. Build it **in the catalogue first**, before any screen uses it. Show every state: rest, hover, pressed,
   focus, disabled, and busy, selected or invalid where they exist. Then long words, and one real place.
   Use words from Conduit ("web-01", "Open session"), never "Lorem" or "Button 1".
3. Copy the shape of `Button`, `TextInput`, `Dialog` and `ListRow`. Take surfaces and edges from
   `components/shared/surfaces.ts` (`SHEET`, `TRAY`, `PLATE`, `FLOATING`, `FIELD_BOX`).
4. Shoot it, open the pictures, fix what is off, shoot again.
5. Write the notes: when to use it, when not to and what to take then, what to know, one example. The check
   fails while the page or the notes are still the ones the command wrote.
6. Now use it in the screen, and in every other place that draws the same thing by hand.

To take a part back, delete its folder and its line in `index.ts`.

A part takes words, state and actions as props. It knows no store, no Electron and no data loading. If it
has to tell the app something about the page, that goes through `design-system/host.ts`.

## Rules

1. Nothing in `design-system/` imports from the app.
2. A screen writes no color, pixel size, font, shadow or corner of its own. It uses the names in the README.
3. `className` on a shared part only places it: margins, width, flex, grid, position. It never changes the
   color, height, text size, corner or font. `cx` does not merge classes, so such a class may not even win.
4. No hand-made button, input, select, textarea, dialog or menu in a screen.
5. Every part has a show page and notes.
6. One class for one property on an element. No `!`, no time or speed written into a part.
7. Changing a screen's look moves no control. Same place, same words, same tooltip, same `aria-label`, same
   keys, same `data-cv-*` hooks. The live tests and people depend on them.
8. A new library comes in only with a part that needs it now.

## Commands

Options stand after `--`, or npm keeps them for itself.

| Command | What it does |
|---|---|
| `npm run design` | The catalogue at http://localhost:1430. The address keeps the switches: `?part=Button&mode=dark&scheme=ember` |
| `npm run design:new <Name>` | Makes a new part |
| `npm run design:shoot <Name>` | Takes pictures of parts, light and dark, and prints their paths. After `--`: `--scheme midnight`, `--mode dark`, `--example "Sizes" --zoom 4`, `--all`, `--out <folder>` |
| `npm run design:check` | Checks the rules, type checks `design-system/` without the app and builds its page on its own, about 6 seconds. Needs Google Chrome. The normal test run checks the rules and the types |
| `npm run design:check -- --quick` | The rules only, about a second |
| `npm run design:check -- --lower` | Writes the smaller number to `exception-ceiling.json` after something left `exceptions.json` |
| `npm run design:check -- --list src/components/vault` | Lists what these screens draw by hand, the exceptions included |
| `npm run design:tokens` | Writes `tokens/tokens.json` again after a change to the CSS in `tokens/` |
| `npm run design:standalone` | Only the page: installed as a package in a plain web page, every part opened. `-- --keep` leaves it for a look |
| `npx vitest run design-system` | The tests |

## When `design:check` fails

- **It names a line.** Do what it says after "Use". If a part lacks the look you need, extend the part.
- **A screen draws a part by hand.** Take the part. There is no list of old cases that may stay.
- **It truly cannot come from the system**, like a color swatch or a terminal's own colors: add it to
  `design-system/scripts/exceptions.json` with the rule, the text it matches, the count and the reason, in one
  plain sentence that says why no part can do it. This is rare. When the thing is
  gone or its file moves, take the entry out or move it, or the check fails.
- **The list of exceptions grew.** `design-system/scripts/exception-ceiling.json` holds how many of each rule
  the list may excuse, so it only gets shorter. Raising a number there needs the owner's yes: ask first, and
  never raise it just to make the check pass. After taking an entry out, `npm run design:check -- --lower`
  writes the smaller number.
- **`types` or `standalone` fails.** A part needs something only the app has: an import, `window.electron`,
  a class or a token from the app's CSS. Give it a prop, or a function in `host.ts`.
- **A color is too faint.** Change the token until the ratio it names is met. The pairs are listed in
  `design-system/scripts/lib/tokenContract.ts`.
- **A package is not declared.** Add it to `design-system/package.json`, in `peerDependencies` if a part
  needs it, or do without it.

The check reads names, not minds. It follows constants, props and small functions, also across files. It does
not see a `div` with `onClick`, controls inside a string of HTML, or `min-h-*` on a part. The rules hold there
too.

## The taste

Clean, modern, quiet. Thin lines, small steps of gray, one strong blue. Depth comes from the tray card: a
quiet gray tray that holds a title, with a crisp sheet on top that holds the content.

Do:

- Fill one button per view, the thing most people came to do. Everything else is a plain or quiet button.
- Use a tray card for a titled group of rows, or for one question.
- Show a state by more than its color: a shape, a word, a weight, a tooltip.
- Color only the small drawing of an entry's type. Green is for connected and done, amber for "needs you",
  red for errors.
- Line things up. Controls in a row share a height, text starts at the same place, numbers use
  `tabular-nums`.
- Leave quiet things still. Only what does something answers the pointer.
- Write plain words in sentence case. A button says what it does: "Delete", not "OK".
- Check light, dark, and Midnight in dark, where pages are pure black.

Do not:

- Look playful: no thick colored tiles, big color fills, chunky keys, rounded letters or bounce.
- Look like Cloudflare: no name, logo or orange of theirs.
- Put a tray in a tray, or a tray card around a single item.
- Add gradients, glows, blur, shadows beyond the four, or a colored square behind an icon.
- Use text under 12px, capitals for labels, or gray so light it is hard to read.
- Loop an animation, unless the thing is happening right now.
- Leave two looks side by side, or two copies of the same part.

## Before you say it is done

- Open the pictures of every part you touched, light and dark. Is the padding even, the text centered, every
  line whole, the focus ring not cut off? Next to `Button` and `ListRow`, is it the same family?
- See the screen itself in the real app. `node scripts/verify/run.mjs restyle --only settings` (or home, chats,
  dialogs, new-entry, entries, menus, toasts, vaults, tabs, sessions) opens it on sample data and checks that no
  control was lost or renamed.
- `npm run design:check`, `npx vitest run design-system` and the tests of the screen pass.

## Report back

Which parts you took, extended or made, and why nothing existing fit if you made one. The paths of the
pictures. The result of `design:check` as printed, and never a pass you did not see.
