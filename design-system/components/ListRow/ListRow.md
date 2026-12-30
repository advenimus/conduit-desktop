# ListRow

One thing in a list. The whole row is one target.

## When to use it

- Things of the same kind under each other: sessions, chats, runs, search results.
- Rows a person ticks: give `checked` and `onCheckedChange`, and the whole row ticks the box.

## When not to

- Things inside each other, such as entries in folders: `TreeRow`.
- A setting with its control: `SettingsRow`. Pages of a dialog: `NavList`.
- Actions in a menu: `MenuItem`.

## Good to know

- `size` is `md` (30px) in side panes and `lg` (38px) in pages. A `description` makes it 44px by itself.
- A page's row grows with what is in it. When `children` put the name and the facts side by side in a wide list and one over the other in a narrow one, the narrow row becomes 44px, as with a `description`. Rows then stand `gap-px` apart at every width.
- In a side pane names are quiet, and the chosen one is ink at weight 500, as in `NavList`: on the canvas the fill of a chosen row is close to the one under the pointer. Do not set the weight in the screen.
- `detail` is a further line that may hold more than words. In a page (`size="lg"`) the row has 2px more above and below it. Alone, without a `description`, it makes a side pane's row taller and leaves its name quiet.
- `detail` runs under the `meta`, up to the row's right edge. The drawing, the `meta` and the actions stay on the lines above it, so they line up with the rows around it. Cut long words with `block truncate`.
- `leading` is one 16px drawing or an entry's chip. `meta` is a time, a count, an address or a state, always visible on the right.
- The digits of `meta` all have one width, and so do those of a `description` that is only a number or an IP address. Other words keep their natural shape, because even digits also widen the hyphen in "svc-admin". For a column of times in the second line, wrap the words in a `tabular-nums` span.
- With `disabled` all but the `meta` fades, so it can say why the row cannot be picked: "Here now", "already back".
- `trailing` holds one or two small `IconButton`s. They show under the pointer and for the keyboard. With `trailingOverlay` they cover the meta instead of taking their own room. Set `--row-surface` to the surface the list lies on, or they show a patch.
- With `trailingVisible` the actions are always in sight, on the line of the name. Use it for a short list where the actions are the reason the rows are there, such as messages that wait to be sent. A long list gets restless with it. The row itself then stays still under the pointer.
- Add `trailingWraps` where such a row can get narrow and has a wide action. Under 256px the actions then take a line of their own, under the first word, so the words can still be read. It is for rows without `onClick`.
- With `trailingOverlay` the whole `meta` fades. A state that must stay readable, such as "Port closed", is part of the row's words: put it in `children`, after the name, and leave the `meta` to what the actions may cover.
- In a list that mixes one and two lines, give the short rows `wideInset` so the drawings line up.
- `nested` is for a row that belongs to the row above it, such as the sessions of a chat. What it starts with stands under the first word of that row. For folders inside each other set the start with `style`, by `TREE_INDENT_PX` a level.
- A row without `onClick` only shows something, so it does not answer the pointer.
- In a listbox give `role="option"`. Selection then goes to `aria-selected` and focus shows as a fill.

```tsx
<ListRow
  leading={<EntryIcon entry={entry} />}
  meta="10.0.10.11"
  selected={open}
  trailing={<IconButton size="sm" icon="close" label="Close web-01" onClick={close} />}
  trailingOverlay
  onClick={show}
>
  web-01
</ListRow>
```
