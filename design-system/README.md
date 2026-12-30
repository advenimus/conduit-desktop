# Conduit design system

The colors, fonts, icons and shared parts of Conduit's desktop app, in one folder that knows nothing about the app around it.

**The idea.** Thin lines, small steps of gray, one strong blue. Depth comes from the tray card: a quiet gray tray that holds a title, with a crisp sheet on top that holds the content.

## Run it

- `npm run design` opens the catalogue at http://localhost:1430: every part in every state, with search and with switches for color scheme, light or dark, icon set and reduced motion. The address keeps all of it, for example `?part=Button&mode=dark&scheme=ember`. Add `&bare` for the part alone.
- `npm run design:new <Name>` makes a new part with its page, notes and test.
- `npm run design:check` finds what a screen draws by hand instead of taking a part, a package the folder does not declare, and a color too faint to read. It also type checks this folder without the app and builds its page on its own (about 6 seconds, needs Google Chrome). `-- --quick` checks the rules only. The normal test run checks the rules and the types.
- `npm run design:shoot <Name>` takes pictures of a part, light and dark.
- `npm run design:tokens` writes `tokens/tokens.json` again after a change to the CSS in `tokens/`.
- `npm run design:standalone` is the last of those checks alone: a plain web page with this folder installed as a package, which opens every part. `-- --keep` leaves the page to look at.
- `npx tsc -p design-system` checks its types without the app.
- `npx vitest run design-system` runs its tests as part of the app's. `npx vitest run --config design-system/vitest.config.ts` runs them without the app, also from a copy of this folder somewhere else.
- `npx vite build --config design-system/vite.config.ts` builds the catalogue on its own, into `catalogue/dist`.

## Use it

```tsx
import { Button, Dialog } from "@conduit/design-system";
import { SearchIcon } from "@conduit/design-system/icons";
```

The page's own stylesheet imports Tailwind first, then one of the two ways in:

| File | For | Brings |
|---|---|---|
| `styles.css` | Any page | Tokens, fonts, Tailwind names, and what the parts need. It sets no rule on the page's own elements |
| `app.css` | The desktop app and the catalogue | `styles.css`, plus the desktop shell's tokens and the rules for the whole page: text cannot be selected, scrollbars and focus rings are ours |

The page's `<html>` needs the class `light` or `dark`. A color scheme other than the default goes in `data-scheme`. `applyAppearanceAttributes()` sets both. With `data-os` set to `macos`, `windows` or `linux`, that system's own fonts stand behind ours.

A page built with Vite and `@tailwindcss/postcss` sets that plugin's `optimize` to `false`. Otherwise Vite cannot find the font files.

### What `styles.css` changes on a page

It gives some of Tailwind's own names our values, for the whole page and not only for the parts:

| Names | What happens to them |
|---|---|
| `text-*` sizes, `rounded-*`, `shadow-*` | Tailwind's own steps are gone (`text-sm`, `rounded-xl`, `shadow-md`). Only the names below exist |
| `font-sans`, `font-mono`, and the page's default font | Inter and JetBrains Mono |
| `font-bold` | 600, the heaviest weight we use |
| `transition-*`, `ease-out` | Our speed and curve |
| `dark:` | Follows the class `dark`, not the system's setting |
| `animate-spin` | Turns in 30 steps a second |

It only adds names to colors, spacing and widths. Tailwind's own colors and steps stay.

## Which name for what

Screens and parts pick from these tables. If two names seem to fit, the one whose "use it for" matches is right, even when both have the same value today.

### Surfaces and lines

| Design name | Token | Utility | Use it for |
|---|---|---|---|
| Canvas | `--c-canvas` | `bg-canvas` | Side panes, the tab strip, the window behind everything |
| Tray | `--c-tray` | `bg-tray` | The lower layer of a tray card |
| Sheet | `--c-sheet` | `bg-sheet` | Pages, the upper layer of a tray card |
| Field | `--c-input-bg`, `--c-btn-secondary-bg` | `bg-input`, or `PLATE` | The inside of fields, plain buttons and chips. The same as the sheet, except on Midnight's black pages, where it stays visible |
| Overlay | `--c-overlay` | `bg-overlay` with `on-overlay` | Menus, dialogs, messages. `on-overlay` gives the sheets inside the color of a field, so Midnight's black sheets are not holes there. `FLOATING` and a dialog bring both |
| Well | `--c-well` | `bg-well` | Code, the track under tabs, the person's chat bubble, a plain button under the pointer |
| Selected | `--c-selected` | `bg-selected` | Selected rows, the track under a progress bar |
| Hover | `--c-hover` | `bg-hover` | A row or a quiet button under the pointer. See-through, so it works on every surface. Rows that lie straight on the canvas take `on-canvas` on their list: light mode's canvas is close to Selected, and it keeps the two apart |
| Under an icon button | `--c-toolbar-hover`, `--c-toolbar-active` | `bg-toolbar-hover`, `bg-toolbar-active` | An `IconButton` under the pointer, and pressed or switched on. The second also fills a quiet `Button` that is on or whose menu is open. See-through and a step darker than Hover, because it can lie on a selected row |
| Raised | `--c-raised` | `bg-raised` | The pill behind a count |
| Hairline | `--c-hairline` | `border-hairline` | Between panes, around trays, between rows |
| Line | `--c-line` | `border-line` | Between things on any surface, such as the thin lines of a tree. See-through |
| Line around a box | `--c-sheet-line`, `--c-overlay-line`, `--c-btn-secondary-border` | `border-sheet-line`, `border-overlay-line`, `border-plate-line` | Around sheets, menus, plain buttons and chips. `SHEET`, `FLOATING` and `PLATE` bring them. The same color as Line on that fill, but solid: a see-through line around a filled box with round corners is slow to draw |
| Line, stronger | `--c-line-strong` | `border-line-strong` | A card's line under the pointer, keyboard keys, the empty part of a slider |
| Edge | `--c-edge` | `border-edge` | Around text boxes and checkboxes. On a selected row it gets darker by itself |

### Text

| Design name | Token | Utility | Use it for |
|---|---|---|---|
| Ink | `--c-ink` | `text-ink` | Main text, names, titles |
| Ink, second | `--c-ink-secondary` | `text-ink-secondary` | Supporting text |
| Ink, quiet | `--c-ink-muted` | `text-ink-muted` | Addresses, times, counts, quiet icons. On a selected row it gets darker by itself |
| Link | `--c-accent-text` | `text-link`, `hover:text-link-hover` | Links |

### The key color, which the scheme changes

| Design name | Token | Utility | Use it for |
|---|---|---|---|
| Key | `--c-btn-primary-bg` | `bg-btn-primary` | The one main action of a view, a checked box, a switch that is on |
| Key, under the pointer | `--c-btn-primary-hover` | `bg-btn-primary-hover` | The same, hovered or pressed |
| Key's edge | `--c-btn-primary-edge` | `border-btn-primary-edge` | The darker line around it |
| Checked edge | `--c-checked-edge` | `border-checked-edge` | The line around a checkbox, a radio or a switch that is on. In light the key's edge; in dark a step lighter than the key, so the box stands out in every scheme |
| Key's shade | `--c-btn-shade` | `bg-btn-shade` | On top of the fill: `bg-btn-primary bg-btn-shade`. The same shade fits the danger button |
| Focus | `--c-focus` | `focus-ring`, `focus-ring-outside` | The focus ring (see Focus) |
| Progress | `--c-progress` | `bg-progress` | The moving part of a progress bar, the filled part of a slider |
| Accent | `--c-accent` | `bg-accent`, `border-accent` | Where a drop would land, a pane's edge while dragging |

### States

| Design name | Token | Utility | Use it for |
|---|---|---|---|
| Live | `--c-live` | `bg-live`, `text-live` | The dot of an open session |
| Connecting | `--c-state-connecting` | `text-connecting` | The dot while connecting. A shape only, never words |
| Good | `--c-success` | `text-success` | Words and icons for "done" and "connected" |
| Waiting | `--c-warning` | `text-warning` | Words and icons for "needs you" |
| Waiting, the surface | `--c-waiting` | `bg-waiting`, `border-waiting-line` | The tray of an approval card, a row that needs the person |
| Bad | `--c-danger` | `text-danger` | Words and icons for errors, a delete in a menu |
| Bad, the button | `--c-btn-danger-bg` | `bg-btn-danger`, `border-btn-danger-edge` | The button that deletes |
| Bad, pressed | `--c-danger-pressed` | `bg-danger-pressed` | A quiet red button while it is pressed |
| Tints | `--c-danger-bg`, `--c-success-bg`, `--c-info-bg` | `bg-danger-bg` with `border-danger-border`, and so on | The fill and line of a notice or a tag |
| Entry types | `--c-entry-ssh` and so on | `text-entry-ssh` and so on | The small drawing of an entry only, never a fill and never words |
| Favorite | `--c-favorite` | `text-favorite` | The filled star |

Color never works alone. Every state also has a shape, a word or a tooltip.

### Type

| Size | Utility | Use it for |
|---|---|---|
| 28 | `text-display` | First run and sign-in |
| 24 | `text-page` | The title of a page |
| 22 | `text-title` | The title of an entry |
| 15 | `text-dialog` | The title of a dialog |
| 14 | `text-heading` | Headings |
| 13 | `text-body` | Everything else |
| 12 | `text-meta` | Small text. Nothing is smaller |

- Weights: `font-normal` (400) for text, `font-medium` (500) for names, buttons and tabs, `font-semibold` (600) for titles.
- `tabular-nums` lines numbers up. Use it for IP addresses, times and counts. Not for names: it also widens the hyphen in "svc-admin". Where a text can be either, `isNumeric` tells.
- Code shows what was typed: neither font joins `!=` or `->` into another sign.

### Size, corners, shadows

| What | Utility | Value |
|---|---|---|
| Buttons and inputs | `h-control`, `h-control-sm`, `h-control-lg` | 32, 26, 36 |
| Rows | `h-row`, `h-row-lg`, `h-row-2line` | 30 in a tree or side pane, 38 in a list, 44 with a second line |
| Icon buttons | `size-toolbar` | 28 |
| Chips | `EntryChip`; `size-chip`, `size-chip-lg` | 22 in a tree, 24 in lists and cards, 44 beside a page's title |
| The title line of a pane | `h-part-title` | 36 |
| Widths | `max-w-content`, `max-w-page` | 720 for reading, 980 for Home |
| Corners | `rounded`, `rounded-chip`, `rounded-md`, `rounded-lg`, `rounded-tray`, `rounded-dialog`, `rounded-full` | 6 small chips and tags, 7 larger chips, 8 buttons and rows, 10 sheets and cards, 11 trays, 14 dialogs |
| Shadows | `shadow-raised`, `shadow-button`, `shadow-overlay`, `shadow-modal` | Sheets and plain buttons, filled buttons, menus and messages, dialogs |

`components/shared/surfaces.ts` holds the combinations several parts need, so nobody puts them together again: `SHEET`, `TRAY`, the same two in amber (`SHEET_WAITING`, `TRAY_WAITING`), `PLATE` (a plain button, a chip), `FLOATING` (a menu, a message), `FIELD_BOX` with `fieldEdge()`, `CHECKED_FILL` (a checkbox, a radio or a switch that is on), and `DISABLED`. `SELECTED_OUTLINE` and `SELECTED_LINE` go with a fill that says "this one" (see Contrast themes). A screen reaches `FLOATING` through `FloatingBox` and a large plate with a drawing through `IconChip`. `cover.ts` beside it is what lies over the end of a row's or a card's words while its actions show, and `fieldButtons.tsx` the small buttons inside a field.

`IconSlot`, `Spinner` and the icons draw in the color of the text around them. That color is the one thing a screen may give them by class, such as `text-ink-muted`.

A tray card is a `TRAY` with a `SHEET` in it, and `TrayCard` draws it. Use one for a titled group of rows or for one question. Not around single items, and never a tray inside a tray.

### Motion

| Token | Time | Use it for |
|---|---|---|
| `--c-motion-fast` | 100 ms | Buttons and rows answering. The default of every `transition-*` |
| `--c-motion-open`, `--c-motion-close` | 180, 120 ms | Dialogs, menus and popovers come in with `animate-pop-in`. The shade behind a dialog comes in with `animate-fade-in`. Menus and popovers take the closing time to leave, with `animate-pop-out`, and so do messages and the side pane. A dialog and its shade are gone at once |
| `--c-motion-slide` | 200 ms | The highlight that slides to another tab |
| `--c-motion-step` | 35 ms | The gap between sections that arrive one after the other: `animate-arrive`, with `--arrive-order` counting from 0 |

With reduced motion every one of them is 0, so things appear in place and `animationend` still fires. What a script moves, such as a smooth scroll or a step that slides, asks `prefersReducedMotion()` first. Never write a time into a part. Nothing loops unless it is happening right now.

### Focus

- `focus-ring` draws 2px inside the edge. It is for rows, fields, tabs and icon buttons, where a strip or a scrolling list would cut off an outside ring.
- `focus-ring-outside` draws 2px outside with a 1px gap. It is for anything that may be filled with the key color, since the ring has the same blue. Keep 3px free around it.
- `focus-fill` is for menu items and list options: the hover fill, no ring. In a contrast theme, where fills are gone, it is a ring.

`app.css` gives every control one of these already. A part takes its own, so it also works on a page that loads only `styles.css`.

### Contrast themes

Windows' contrast themes replace our colors with a few of the person's own and take every fill away. Lines, words and drawings stay. So a part whose fill means something says it once more under `forced-colors:`, in a color of the system: `SELECTED_OUTLINE` around a chosen row, tab or answer, `SELECTED_LINE` for the line under a chosen tab, `bg-[Highlight]` for the filled part of a bar, `bg-[CanvasText]` for a dot or for a line that is drawn as a fill. A mark on such a fill is `HighlightText`, like the tick of a checkbox. A see-through line is drawn there too: where it would say something wrong, it takes the page's color, `border-[Canvas]`. Nobody else sees it.

### Older names

Two tokens have an older name that code still reads by its `--c-*` form. Neither has a Tailwind name, and new work does not use them.

| Older | Now | Read by |
|---|---|---|
| `--c-shell` | `--c-canvas` | The app, for a window's background |
| `--c-editor` | `--c-sheet` | The app, for a terminal's background |

## Color schemes

Seven schemes. A scheme brings one ramp of accent steps, and the key (step 700), link, focus and progress colors come from it. Surfaces and states never change, except that Midnight's pages and panes are pure black in dark mode. The default is shown as "Conduit" and saved as `modern`.

`design:check` and `tokens/__tests__/tokens-cascade.test.ts` check every scheme in both modes: text at 4.5 to 1 on each surface it can meet, and edges, dots and drawings at 3 to 1. The pairs are listed once, in `scripts/lib/tokenContract.ts`.

## The list of exceptions only gets shorter

`scripts/exceptions.json` names what a screen may draw by hand for good. `scripts/exception-ceiling.json` holds how many of each rule it may excuse in all, and `design:check` fails when the list excuses more or fewer. When something leaves the list, `npm run design:check -- --lower` writes the smaller number. A higher number is the owner's call: ask first, then change that file.

## What is where

| Path | Holds |
|---|---|
| `styles.css`, `app.css` | The two ways in |
| `tokens/core.css` | Color, type, space, corners and motion, for any product |
| `tokens/app.css` | Values only the desktop shell needs, such as the tab strip and the side panes |
| `tokens/schemes.css`, `schemes.ts` | The seven color schemes, and their names for a settings page |
| `tokens/theme.css` | The names Tailwind gives the tokens |
| `tokens/parts.css`, `tokens/base.css` | What parts need on any page, and the rules for the whole page |
| `fonts/` | Inter and JetBrains Mono, with their licenses |
| `icons/` | The six icon sets behind one list of names |
| `components/<Name>/` | One folder for each part (see below); `components/shared/` holds helpers and surfaces that several parts use |
| `host.ts` | The plug for the app around the parts |
| `catalogue/` | The page that shows everything. Never part of the app |
| `scripts/` | The `design:` commands, the contract the tokens keep, `exceptions.json` (what a screen may draw by hand, each with its reason) and `exception-ceiling.json` (how many of each rule that list may excuse) |
| `tokens/tokens.json` | The tokens for tools that cannot read CSS, written by `design:tokens` |
| `test/` | What the tests share: the setup, a stand-in for the app, a reader for the focus rules |

## A part's folder

| File | Holds |
|---|---|
| `<Name>.tsx` | The part. Export it in `index.ts` |
| `<Name>.show.tsx` | Its page in the catalogue, found by its file name: a group, one sentence, and examples of every state on the surfaces it really lies on |
| `<Name>.md` | When to use it, when not to, what to know, one example. The catalogue shows it under the examples |
| `<Name>.test.tsx` | What it does, and the few looks that must not drift |

A state that needs a pointer or the keyboard is drawn with `forced("hover")`, or with `<Force>` for an element inside a part. The catalogue copies the page's own `:hover`, `:active` and `:focus` rules for it, so what you see is what the real state looks like.

## Rules

1. **Nothing in here imports from the app.** No stores, no Electron, no data loading. A part gets its words, state and actions from the screen. Lint checks this.
2. **The app plugs in through `host.ts`.** An app that draws native views over the page sets a host once, before the first render, and hears when a dialog or popover covers the page. Without a host, every part still works in a plain web page.
3. **Screens choose parts and write words.** They do not set colors, sizes, corners or fonts. `className` places a part and never restyles it.
4. **Three levels.** Tokens are values, components are single parts, and patterns are made of components. Patterns take plain props too.
5. **CSS is the source of the tokens.**
6. **Copied code says so** in `NOTICE.md`. Names in our code are our own.
7. **A new library comes in only with a part that needs it now.** `package.json` lists what the folder needs, at the versions the app uses, and `design:check` fails on an import it does not list; nothing is installed here.
